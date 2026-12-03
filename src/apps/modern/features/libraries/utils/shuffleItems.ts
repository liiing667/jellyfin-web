import type { Api } from '@jellyfin/sdk';
import type { LibraryApiGetItemsRequest } from '@jellyfin/sdk/lib/generated-client/api/library-api';
import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models/base-item-dto';
import { BaseItemKind } from '@jellyfin/sdk/lib/generated-client/models/base-item-kind';
import { ItemFields } from '@jellyfin/sdk/lib/generated-client/models/item-fields';
import { ItemFilter } from '@jellyfin/sdk/lib/generated-client/models/item-filter';
import { ItemSortBy } from '@jellyfin/sdk/lib/generated-client/models/item-sort-by';
import { LocationType } from '@jellyfin/sdk/lib/generated-client/models/location-type';
import { getLibraryApi } from '@jellyfin/sdk/lib/utils/api/library-api';

import { getFiltersQuery } from 'utils/items';
import type { LibraryViewSettings } from 'types/library';
import { LibraryTab } from 'types/libraryTab';

/** Maximum number of randomized items requested for each selected genre. */
export const SHUFFLE_QUEUE_LIMIT_PER_GENRE = 200;

/**
 * Normalizes genre names stored by the modern filter UI.
 *
 * The filter options are genre names rather than ids. Empty values and duplicate selections
 * are removed so a malformed persisted selection cannot create empty/duplicate requests.
 */
export const normalizeSelectedGenres = (
    genres: readonly string[] | null | undefined
): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];

    for (const genre of genres ?? []) {
        const normalized = genre?.trim();
        if (!normalized || seen.has(normalized)) {
            continue;
        }

        seen.add(normalized);
        result.push(normalized);
    }

    return result;
};

/** Removes duplicate items while retaining the first occurrence in queue order. */
export const dedupeItems = (items: readonly BaseItemDto[]): BaseItemDto[] => {
    const seenIds = new Set<string>();
    const result: BaseItemDto[] = [];

    for (const item of items) {
        const id = item?.Id;
        if (!id || seenIds.has(id)) {
            continue;
        }

        seenIds.add(id);
        result.push(item);
    }

    return result;
};

/** Fisher–Yates shuffle. The random source is injectable for deterministic tests. */
export const shuffleQueueItems = <T>(
    items: readonly T[],
    random: () => number = Math.random
): T[] => {
    const result = [ ...items ];

    for (let index = result.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(random() * (index + 1));
        [ result[index], result[swapIndex] ] = [ result[swapIndex], result[index] ];
    }

    return result;
};

/**
 * Album views display MusicAlbum cards, but shuffle playback is a track queue. Asking for
 * Audio directly prevents the playback manager from expanding only the first album folder.
 */
export const getPlayableShuffleItemTypes = (
    viewType: LibraryTab,
    includeItemTypes: readonly BaseItemKind[] | undefined
): BaseItemKind[] | undefined => {
    if (viewType === LibraryTab.Albums || viewType === LibraryTab.Songs) {
        return [ BaseItemKind.Audio ];
    }

    return includeItemTypes ? [ ...includeItemTypes ] : undefined;
};

export interface GetShuffleItemsRequestArgs {
    userId: string;
    viewType: LibraryTab;
    parentId: string | null | undefined;
    includeItemTypes?: readonly BaseItemKind[];
    libraryViewSettings: LibraryViewSettings;
    /** A single genre for this request. Omit it for the unfiltered/single-request case. */
    genre?: string;
    limit?: number;
}

/**
 * Builds one randomized getItems request.
 *
 * Genres are handled by {@link fetchShuffleItems} as one request per selected genre so the
 * merged queue has OR semantics across genres. The generic filter query still supplies all
 * other active filters.
 */
export const getShuffleItemsRequest = ({
    userId,
    viewType,
    parentId,
    includeItemTypes,
    libraryViewSettings,
    genre,
    limit = SHUFFLE_QUEUE_LIMIT_PER_GENRE
}: GetShuffleItemsRequestArgs): LibraryApiGetItemsRequest => {
    // The spread may contain the selected genre array from the normal list query; the
    // explicit `genres` below replaces it with this request's single OR-union genre.
    const filterQuery = getFiltersQuery(
        viewType,
        libraryViewSettings
    );

    return {
        ...filterQuery,
        userId,
        parentId: parentId ?? undefined,
        recursive: true,
        includeItemTypes: includeItemTypes as BaseItemKind[] | undefined,
        // Playback queues contain playable items, never folder cards.
        filters: [
            ...(filterQuery.filters ?? []),
            ItemFilter.IsNotFolder
        ],
        genres: genre ? [ genre ] : undefined,
        sortBy: [ ItemSortBy.Random ],
        fields: [
            ItemFields.Chapters,
            ItemFields.MediaSources,
            ItemFields.Trickplay
        ],
        excludeLocationTypes: [ LocationType.Virtual ],
        enableTotalRecordCount: false,
        collapseBoxSetItems: false,
        limit
    };
};

export interface FetchShuffleItemsArgs {
    api: Api;
    userId: string;
    viewType: LibraryTab;
    parentId?: string | null;
    includeItemTypes?: readonly BaseItemKind[];
    libraryViewSettings: LibraryViewSettings;
    signal?: AbortSignal;
    /** Random source used when interleaving genre results; defaults to Math.random. */
    random?: () => number;
}

/**
 * Fetches a randomized queue covering every selected genre.
 *
 * With zero or one genre this is a single request, preserving ordinary single-genre shuffle.
 * With multiple genres the server's array/AND-style genre handling would produce an empty or
 * partial intersection, so each genre is requested independently. Results are merged,
 * de-duplicated (a track can belong to several selected genres), and interleaved randomly.
 */
export const fetchShuffleItems = async ({
    api,
    userId,
    viewType,
    parentId,
    includeItemTypes,
    libraryViewSettings,
    signal,
    random
}: FetchShuffleItemsArgs): Promise<BaseItemDto[]> => {
    const selectedGenres = normalizeSelectedGenres(libraryViewSettings.Filters?.Genres);
    // One undefined genre represents the normal unfiltered request.
    const requestGenres: Array<string | undefined> = selectedGenres.length > 0 ?
        selectedGenres :
        [ undefined ];
    const playableItemTypes = getPlayableShuffleItemTypes(viewType, includeItemTypes);
    const libraryApi = getLibraryApi(api);

    const responses = await Promise.all(
        requestGenres.map(genre =>
            libraryApi.getItems(
                getShuffleItemsRequest({
                    userId,
                    viewType,
                    parentId,
                    includeItemTypes: playableItemTypes,
                    libraryViewSettings,
                    genre
                }),
                { signal }
            )
        )
    );

    const mergedItems = responses.flatMap(response => response.data?.Items ?? []);
    return shuffleQueueItems(dedupeItems(mergedItems), random);
};

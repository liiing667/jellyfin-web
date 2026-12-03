import type { Api } from '@jellyfin/sdk';
import { ImageType } from '@jellyfin/sdk/lib/generated-client/models/image-type';
import { BaseItemKind } from '@jellyfin/sdk/lib/generated-client/models/base-item-kind';
import { ItemFilter } from '@jellyfin/sdk/lib/generated-client/models/item-filter';
import { ItemSortBy } from '@jellyfin/sdk/lib/generated-client/models/item-sort-by';
import { SortOrder } from '@jellyfin/sdk/lib/generated-client/models/sort-order';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type LibraryViewSettings, ViewMode } from 'types/library';
import { LibraryTab } from 'types/libraryTab';

import {
    dedupeItems,
    fetchShuffleItems,
    getPlayableShuffleItemTypes,
    getShuffleItemsRequest,
    normalizeSelectedGenres,
    shuffleQueueItems
} from './shuffleItems';

const getItemsMock = vi.fn();

vi.mock('@jellyfin/sdk/lib/utils/api/library-api', () => ({
    getLibraryApi: () => ({
        getItems: getItemsMock
    })
}));

vi.mock('utils/items', () => ({
    getFiltersQuery: (_viewType: LibraryTab, settings: LibraryViewSettings) => ({
        genres: settings.Filters?.Genres,
        tags: settings.Filters?.Tags,
        filters: settings.Filters?.Status
    })
}));

const api = {} as Api;

const settingsWithGenres = (genres?: string[]): LibraryViewSettings => ({
    SortBy: [ ItemSortBy.SortName ],
    SortOrder: SortOrder.Ascending,
    StartIndex: 0,
    CardLayout: false,
    ImageType: ImageType.Primary,
    ViewMode: ViewMode.GridView,
    ShowTitle: true,
    Filters: {
        Genres: genres,
        Tags: [ 'live' ],
        Status: [ ItemFilter.IsFavorite ]
    }
});

describe('normalizeSelectedGenres', () => {
    it('trims and de-duplicates selected genre names', () => {
        expect(normalizeSelectedGenres([ ' Rock ', 'Jazz', 'Rock', '', '  ' ])).toEqual([
            'Rock',
            'Jazz'
        ]);
    });

    it('returns an empty array for missing selections', () => {
        expect(normalizeSelectedGenres(undefined)).toEqual([]);
        expect(normalizeSelectedGenres(null)).toEqual([]);
    });
});

describe('dedupeItems', () => {
    it('keeps the first item for each id and drops id-less items', () => {
        const first = { Id: 'song-1', Name: 'First' } as never;
        const duplicate = { Id: 'song-1', Name: 'Duplicate' } as never;
        const second = { Id: 'song-2' } as never;
        const missingId = { Name: 'No id' } as never;

        expect(dedupeItems([ first, duplicate, second, missingId ])).toEqual([
            first,
            second
        ]);
    });
});

describe('shuffleQueueItems', () => {
    it('returns a permutation with the same items when using a seeded source', () => {
        const items = [ 1, 2, 3, 4, 5 ];
        const randomValues = [ 0.9, 0.1, 0.5, 0.2 ];
        let call = 0;
        const random = () => randomValues[call++ % randomValues.length];

        const shuffled = shuffleQueueItems(items, random);

        expect(shuffled).toHaveLength(items.length);
        expect([ ...shuffled ].sort((a, b) => a - b)).toEqual(items);
        expect(shuffled).not.toBe(items);
    });
});

describe('getPlayableShuffleItemTypes', () => {
    it('uses audio items for music album and song shuffle queues', () => {
        expect(getPlayableShuffleItemTypes(
            LibraryTab.Albums,
            [ BaseItemKind.MusicAlbum ]
        )).toEqual([ BaseItemKind.Audio ]);
        expect(getPlayableShuffleItemTypes(
            LibraryTab.Songs,
            [ BaseItemKind.Audio ]
        )).toEqual([ BaseItemKind.Audio ]);
    });

    it('preserves item types for non-music views', () => {
        expect(getPlayableShuffleItemTypes(
            LibraryTab.Movies,
            [ BaseItemKind.Movie ]
        )).toEqual([ BaseItemKind.Movie ]);
        expect(getPlayableShuffleItemTypes(LibraryTab.Songs, undefined)).toEqual([
            BaseItemKind.Audio
        ]);
    });
});

describe('getShuffleItemsRequest', () => {
    it('builds one genre request while preserving the other filters', () => {
        const request = getShuffleItemsRequest({
            userId: 'user-1',
            viewType: LibraryTab.Songs,
            parentId: 'music-library',
            includeItemTypes: [ BaseItemKind.Audio ],
            libraryViewSettings: settingsWithGenres([ 'Rock', 'Jazz' ]),
            genre: 'Rock'
        });

        expect(request).toMatchObject({
            userId: 'user-1',
            parentId: 'music-library',
            recursive: true,
            includeItemTypes: [ BaseItemKind.Audio ],
            genres: [ 'Rock' ],
            tags: [ 'live' ],
            sortBy: [ ItemSortBy.Random ],
            enableTotalRecordCount: false
        });
        expect(request.filters).toEqual(expect.arrayContaining([
            ItemFilter.IsFavorite,
            ItemFilter.IsNotFolder
        ]));
    });

    it('omits genres for the unfiltered request and always excludes folders', () => {
        const request = getShuffleItemsRequest({
            userId: 'user-1',
            viewType: LibraryTab.Songs,
            parentId: null,
            includeItemTypes: [ BaseItemKind.Audio ],
            libraryViewSettings: settingsWithGenres([])
        });

        expect(request.parentId).toBeUndefined();
        expect(request.genres).toBeUndefined();
        expect(request.filters).toContain(ItemFilter.IsNotFolder);
    });
});

describe('fetchShuffleItems', () => {
    beforeEach(() => {
        getItemsMock.mockReset();
    });

    it('requests every selected genre and merges, de-duplicates and shuffles results', async () => {
        getItemsMock
            .mockResolvedValueOnce({ data: { Items: [ { Id: 'rock-1' }, { Id: 'shared' } ] } })
            .mockResolvedValueOnce({ data: { Items: [ { Id: 'shared' }, { Id: 'jazz-1' } ] } });

        const items = await fetchShuffleItems({
            api,
            userId: 'user-1',
            viewType: LibraryTab.Songs,
            parentId: 'music-library',
            includeItemTypes: [ BaseItemKind.Audio ],
            libraryViewSettings: settingsWithGenres([ 'Rock', 'Jazz' ]),
            random: () => 0.25
        });

        expect(getItemsMock).toHaveBeenCalledTimes(2);
        expect(getItemsMock.mock.calls[0][0].genres).toEqual([ 'Rock' ]);
        expect(getItemsMock.mock.calls[1][0].genres).toEqual([ 'Jazz' ]);
        expect(items.map(item => item.Id).sort()).toEqual([
            'jazz-1',
            'rock-1',
            'shared'
        ]);
    });

    it('uses a single request for one genre and passes the abort signal through', async () => {
        const controller = new AbortController();
        getItemsMock.mockResolvedValue({ data: { Items: [ { Id: 'rock-1' } ] } });

        await fetchShuffleItems({
            api,
            userId: 'user-1',
            viewType: LibraryTab.Songs,
            parentId: 'music-library',
            includeItemTypes: [ BaseItemKind.Audio ],
            libraryViewSettings: settingsWithGenres([ 'Rock' ]),
            signal: controller.signal
        });

        expect(getItemsMock).toHaveBeenCalledTimes(1);
        expect(getItemsMock.mock.calls[0][0].genres).toEqual([ 'Rock' ]);
        expect(getItemsMock.mock.calls[0][1]).toEqual({ signal: controller.signal });
    });

    it('uses one unfiltered request when no genre is selected', async () => {
        getItemsMock.mockResolvedValue({ data: { Items: [ { Id: 'song-1' } ] } });

        await fetchShuffleItems({
            api,
            userId: 'user-1',
            viewType: LibraryTab.Albums,
            parentId: 'music-library',
            includeItemTypes: [ BaseItemKind.MusicAlbum ],
            libraryViewSettings: settingsWithGenres(undefined)
        });

        expect(getItemsMock).toHaveBeenCalledTimes(1);
        expect(getItemsMock.mock.calls[0][0].genres).toBeUndefined();
        expect(getItemsMock.mock.calls[0][0].includeItemTypes).toEqual([ BaseItemKind.Audio ]);
    });

    it('rejects when a genre request fails so the caller can retain the previous queue', async () => {
        getItemsMock.mockRejectedValueOnce(new Error('network down'));

        await expect(fetchShuffleItems({
            api,
            userId: 'user-1',
            viewType: LibraryTab.Songs,
            parentId: 'music-library',
            includeItemTypes: [ BaseItemKind.Audio ],
            libraryViewSettings: settingsWithGenres([ 'Rock', 'Jazz' ])
        })).rejects.toThrow('network down');
    });
});

import { CollectionType } from '@jellyfin/sdk/lib/generated-client/models/collection-type';
import { ItemSortBy } from '@jellyfin/sdk/lib/generated-client/models/item-sort-by';
import React, { FC, useCallback } from 'react';
import Shuffle from '@mui/icons-material/Shuffle';
import Button from '@mui/material/Button';

import { useLibrary } from 'apps/modern/features/libraries/hooks/useLibrary';
import { playbackManager } from 'components/playback/playbackmanager';
import globalize from 'lib/globalize';
import { getFiltersQuery } from 'utils/items';
import { LibraryViewSettings } from 'types/library';
import { LibraryTab } from 'types/libraryTab';
import type { ItemDto } from 'types/base/models/item-dto';

import { useShufflePlayback, type ShufflePlaybackStatus } from '../hooks/useShufflePlayback';

interface ShuffleButtonProps {
    item: ItemDto | undefined
    items: ItemDto[]
    viewType: LibraryTab
    collectionType: CollectionType | undefined
    hasFilters: boolean
    isTextVisible: boolean
    libraryViewSettings: LibraryViewSettings
}

const SHUFFLE_STATUS_MESSAGE_KEYS: Partial<Record<ShufflePlaybackStatus, string>> = {
    empty: 'MessageShuffleNoItems',
    error: 'MessageShuffleFailed'
};

const ShuffleButton: FC<ShuffleButtonProps> = ({
    item,
    items,
    viewType,
    collectionType,
    hasFilters,
    isTextVisible,
    libraryViewSettings
}) => {
    const { itemsResult, content } = useLibrary();
    const isPending = itemsResult?.isPending ?? true;
    const totalRecordCount = itemsResult?.data?.TotalRecordCount ?? 0;

    // The multi-genre OR-union queue is specific to the music library's album and song
    // shuffle surfaces. Other library views keep their established playback/query path.
    const isMusicShuffle = viewType === LibraryTab.Albums || viewType === LibraryTab.Songs;
    const { status, shuffle: shuffleMusic } = useShufflePlayback({
        item,
        viewType,
        hasFilters,
        libraryViewSettings,
        includeItemTypes: content?.itemType
    });

    const shuffleLegacy = useCallback(() => {
        // For the Homevideos library Videos tab, pass items directly to playback since
        // the playback manager hardcodes MediaTypes: 'Photo' for the Homevideos library
        // which would exclude videos from the queue
        if (item && !hasFilters && !(viewType === LibraryTab.Videos && collectionType === CollectionType.Homevideos)) {
            playbackManager.shuffle(item);
        } else {
            playbackManager.play({
                items,
                autoplay: true,
                queryOptions: {
                    ParentId: item?.Id ?? undefined,
                    ...getFiltersQuery(viewType, libraryViewSettings),
                    SortBy: [ItemSortBy.Random]
                }
            }).catch(err => {
                console.error('[ShuffleButton] failed to play', err);
            });
        }
    }, [collectionType, hasFilters, item, items, libraryViewSettings, viewType]);

    const isShuffleLoading = isMusicShuffle && status === 'loading';
    const statusMessageKey = SHUFFLE_STATUS_MESSAGE_KEYS[status] ?? 'Shuffle';
    const buttonTitle = isMusicShuffle ?
        globalize.translate(statusMessageKey) :
        globalize.translate('Shuffle');

    const handleClick = () => {
        if (isMusicShuffle) {
            shuffleMusic();
            return;
        }

        shuffleLegacy();
    };

    // Genre-filtered music shuffle performs its own OR-union request, so a zero count from
    // the normal AND-style list query must not disable that action. Other views retain the
    // original guard for libraries with zero or one available item.
    const isDisabled = isPending
        || isShuffleLoading
        || (isMusicShuffle ?
            (!hasFilters && totalRecordCount <= 1) :
            totalRecordCount <= 1);

    return (
        <Button
            type='button'
            title={buttonTitle}
            aria-busy={isShuffleLoading}
            startIcon={isTextVisible ? <Shuffle /> : undefined}
            onClick={handleClick}
            disabled={isDisabled}
        >
            {isTextVisible ? (
                globalize.translate('Shuffle')
            ) : (
                <Shuffle />
            )}
        </Button>
    );
};

export default ShuffleButton;

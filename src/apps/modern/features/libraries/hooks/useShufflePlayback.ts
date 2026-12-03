import type { BaseItemKind } from '@jellyfin/sdk/lib/generated-client/models/base-item-kind';
import { useCallback, useEffect, useRef, useState } from 'react';

import { playbackManager } from 'components/playback/playbackmanager';
import toast from 'components/toast/toast';
import { useApi } from 'hooks/useApi';
import globalize from 'lib/globalize';
import type { LibraryViewSettings } from 'types/library';
import { LibraryTab } from 'types/libraryTab';
import type { ItemDto } from 'types/base/models/item-dto';

import { fetchShuffleItems } from '../utils/shuffleItems';

export type ShufflePlaybackStatus = 'idle' | 'loading' | 'empty' | 'error';

interface UseShufflePlaybackArgs {
    item: ItemDto | undefined;
    viewType: LibraryTab;
    hasFilters: boolean;
    libraryViewSettings: LibraryViewSettings;
    includeItemTypes?: BaseItemKind[];
}

const isAbortError = (error: unknown, signal?: AbortSignal): boolean => {
    if (signal?.aborted) {
        return true;
    }

    if (typeof error === 'object' && error !== null) {
        const errorName = (error as { name?: string }).name;
        return errorName === 'AbortError' || errorName === 'CanceledError';
    }

    return false;
};

/**
 * Coordinates the library shuffle action.
 *
 * Filtered shuffle builds a genre-covering queue through {@link fetchShuffleItems} and only
 * hands a successful, non-empty queue to the playback manager. A failed generation or
 * playback start therefore leaves the existing player queue untouched and never falls back
 * to an unfiltered whole-library shuffle.
 *
 * A monotonic request generation plus an AbortController invalidates in-flight work whenever
 * the persisted filter selection changes. The same `shuffle` callback can be invoked again
 * after an error to retry the current selection.
 */
export const useShufflePlayback = ({
    item,
    viewType,
    hasFilters,
    libraryViewSettings,
    includeItemTypes
}: UseShufflePlaybackArgs) => {
    const { api, user } = useApi();
    const [ status, setStatus ] = useState<ShufflePlaybackStatus>('idle');

    const requestGenerationRef = useRef(0);
    const abortControllerRef = useRef<AbortController | null>(null);
    const lastSuccessfulQueueRef = useRef<ItemDto[] | null>(null);

    // Serialize the complete selection so any filter change (not only genres) invalidates
    // a request built from the previous settings.
    const selectionKey = JSON.stringify(libraryViewSettings);
    const selectionKeyRef = useRef(selectionKey);
    selectionKeyRef.current = selectionKey;
    const settingsRef = useRef(libraryViewSettings);
    settingsRef.current = libraryViewSettings;

    useEffect(() => {
        // The selection changed: invalidate the generation and cancel the network request.
        requestGenerationRef.current += 1;
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setStatus('idle');
    }, [ selectionKey ]);

    useEffect(() => {
        return () => {
            abortControllerRef.current?.abort();
            abortControllerRef.current = null;
        };
    }, []);

    const shuffle = useCallback(() => {
        // Without active filters, retain the established server/player shuffle path, including
        // single-genre libraries opened directly as a MusicGenre item.
        if (item && !hasFilters) {
            try {
                Promise.resolve(playbackManager.shuffle(item)).catch(error => {
                    console.error('[ShuffleButton] failed to shuffle', error);
                    setStatus('error');
                    toast(globalize.translate('MessageShuffleFailed'));
                });
            } catch (error) {
                console.error('[ShuffleButton] failed to shuffle', error);
                setStatus('error');
                toast(globalize.translate('MessageShuffleFailed'));
            }
            return;
        }

        if (!api || !user?.Id) {
            console.warn('[ShuffleButton] cannot build a filtered queue before the API user is available');
            setStatus('error');
            toast(globalize.translate('MessageShuffleFailed'));
            return;
        }

        // Start a new generation and cancel any previous request still in flight.
        requestGenerationRef.current += 1;
        const requestGeneration = requestGenerationRef.current;
        const requestSelectionKey = selectionKeyRef.current;
        abortControllerRef.current?.abort();

        const abortController = new AbortController();
        abortControllerRef.current = abortController;
        setStatus('loading');

        fetchShuffleItems({
            api,
            userId: user.Id,
            viewType,
            parentId: item?.Id,
            includeItemTypes,
            libraryViewSettings: settingsRef.current,
            signal: abortController.signal
        }).then(queueItems => {
            const isCurrentRequest = requestGeneration === requestGenerationRef.current
                && requestSelectionKey === selectionKeyRef.current;

            if (!isCurrentRequest) {
                return;
            }

            if (queueItems.length === 0) {
                // Do not call playback with an empty queue and do not replace the current queue.
                setStatus('empty');
                toast(globalize.translate('MessageShuffleNoItems'));
                return;
            }

            playbackManager.play({
                items: queueItems,
                autoplay: true
            }).then(() => {
                if (requestGeneration !== requestGenerationRef.current) {
                    return;
                }

                lastSuccessfulQueueRef.current = queueItems;
                setStatus('idle');
            }).catch(error => {
                console.error('[ShuffleButton] failed to start shuffle playback', error);
                if (requestGeneration === requestGenerationRef.current) {
                    // The previous player queue remains intact; retry uses the same selection.
                    setStatus('error');
                    toast(globalize.translate('MessageShuffleFailed'));
                }
            });
        }).catch(error => {
            if (isAbortError(error, abortController.signal)) {
                return;
            }

            if (requestGeneration !== requestGenerationRef.current
                || requestSelectionKey !== selectionKeyRef.current) {
                return;
            }

            console.error('[ShuffleButton] failed to generate the shuffle queue', error);
            // No playback call and no whole-library fallback: the previous queue is preserved.
            setStatus('error');
            toast(globalize.translate('MessageShuffleFailed'));
        });
    }, [ api, user?.Id, item, hasFilters, viewType, includeItemTypes ]);

    return {
        status,
        isLoading: status === 'loading',
        isEmpty: status === 'empty',
        isError: status === 'error',
        lastQueue: lastSuccessfulQueueRef.current,
        shuffle,
        retry: shuffle
    };
};

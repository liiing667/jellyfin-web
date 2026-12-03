import type { Api } from '@jellyfin/sdk';
import type { UserDto } from '@jellyfin/sdk/lib/generated-client';
import { BaseItemKind } from '@jellyfin/sdk/lib/generated-client/models/base-item-kind';
import { ImageType } from '@jellyfin/sdk/lib/generated-client/models/image-type';
import { SortOrder } from '@jellyfin/sdk/lib/generated-client/models/sort-order';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { playbackManager } from 'components/playback/playbackmanager';
import toast from 'components/toast/toast';
import { useApi } from 'hooks/useApi';
import { type LibraryViewSettings, ViewMode } from 'types/library';
import { LibraryTab } from 'types/libraryTab';

import { fetchShuffleItems } from '../utils/shuffleItems';
import { useShufflePlayback } from './useShufflePlayback';

vi.mock('hooks/useApi', () => ({
    useApi: vi.fn()
}));

vi.mock('components/playback/playbackmanager', () => ({
    playbackManager: {
        play: vi.fn(),
        shuffle: vi.fn()
    }
}));

vi.mock('components/toast/toast', () => ({
    default: vi.fn()
}));

vi.mock('lib/globalize', () => ({
    default: {
        translate: (key: string) => key
    }
}));

vi.mock('../utils/shuffleItems', () => ({
    fetchShuffleItems: vi.fn()
}));

const mockedUseApi = vi.mocked(useApi);
const mockedFetchShuffleItems = vi.mocked(fetchShuffleItems);
const mockedPlay = vi.mocked(playbackManager.play);
const mockedShuffle = vi.mocked(playbackManager.shuffle);
const mockedToast = vi.mocked(toast);

const libraryItem = { Id: 'music-library', ServerId: 'server-1' } as never;

const createSettings = (genres: string[] | undefined = [ 'Rock', 'Jazz' ]): LibraryViewSettings => ({
    SortBy: [],
    SortOrder: SortOrder.Ascending,
    StartIndex: 0,
    CardLayout: false,
    ImageType: ImageType.Primary,
    ViewMode: ViewMode.GridView,
    ShowTitle: true,
    Filters: genres ? { Genres: genres } : undefined
});

interface RenderOptions {
    settings?: LibraryViewSettings;
    hasFilters?: boolean;
}

const renderShuffleHook = (options: RenderOptions = {}) => {
    const settings = options.settings ?? createSettings();
    const hasFilters = options.hasFilters ?? true;

    return renderHook(
        ({ currentSettings, currentHasFilters }) => useShufflePlayback({
            item: libraryItem,
            viewType: LibraryTab.Songs,
            hasFilters: currentHasFilters,
            libraryViewSettings: currentSettings,
            includeItemTypes: [ BaseItemKind.Audio ]
        }),
        {
            initialProps: {
                currentSettings: settings,
                currentHasFilters: hasFilters
            }
        }
    );
};

describe('useShufflePlayback', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockedUseApi.mockReturnValue({
            api: {} as Api,
            user: { Id: 'user-1' } as UserDto
        });
        mockedPlay.mockResolvedValue(undefined as never);
        mockedShuffle.mockReturnValue(undefined as never);
    });

    it('uses the existing player shuffle path for an unfiltered library', () => {
        const { result } = renderShuffleHook({
            settings: createSettings(undefined),
            hasFilters: false
        });

        act(() => {
            result.current.shuffle();
        });

        expect(mockedShuffle).toHaveBeenCalledWith(libraryItem);
        expect(mockedFetchShuffleItems).not.toHaveBeenCalled();
        expect(mockedPlay).not.toHaveBeenCalled();
    });

    it('fetches a multi-genre queue and plays the deduplicated items directly', async () => {
        const queue = [ { Id: 'rock-1' }, { Id: 'jazz-1' } ];
        mockedFetchShuffleItems.mockResolvedValue(queue as never);
        const settings = createSettings([ 'Rock', 'Jazz' ]);
        const { result } = renderShuffleHook({ settings });

        act(() => {
            result.current.shuffle();
        });

        expect(result.current.status).toBe('loading');
        expect(mockedFetchShuffleItems).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'user-1',
            parentId: 'music-library',
            viewType: LibraryTab.Songs,
            includeItemTypes: [ BaseItemKind.Audio ],
            libraryViewSettings: settings
        }));

        await waitFor(() => {
            expect(mockedPlay).toHaveBeenCalledTimes(1);
        });
        expect(mockedPlay).toHaveBeenCalledWith({
            items: queue,
            autoplay: true
        });
        await waitFor(() => {
            expect(result.current.status).toBe('idle');
        });
        expect(mockedShuffle).not.toHaveBeenCalled();
    });

    it('shows an empty state without replacing the current queue when no items match', async () => {
        mockedFetchShuffleItems.mockResolvedValue([] as never);
        const { result } = renderShuffleHook();

        act(() => {
            result.current.shuffle();
        });

        await waitFor(() => {
            expect(result.current.status).toBe('empty');
        });
        expect(mockedToast).toHaveBeenCalledWith('MessageShuffleNoItems');
        expect(mockedPlay).not.toHaveBeenCalled();
    });

    it('keeps the previous queue after a generation failure and retries the current selection', async () => {
        const previousQueue = [ { Id: 'previous-1' } ];
        const retriedQueue = [ { Id: 'retry-1' } ];
        mockedFetchShuffleItems
            .mockResolvedValueOnce(previousQueue as never)
            .mockRejectedValueOnce(new Error('network failure'))
            .mockResolvedValueOnce(retriedQueue as never);

        const { result } = renderShuffleHook();

        act(() => {
            result.current.shuffle();
        });
        await waitFor(() => {
            expect(mockedPlay).toHaveBeenLastCalledWith({
                items: previousQueue,
                autoplay: true
            });
        });

        act(() => {
            result.current.retry();
        });
        await waitFor(() => {
            expect(result.current.status).toBe('error');
        });
        expect(mockedToast).toHaveBeenCalledWith('MessageShuffleFailed');
        expect(mockedPlay).toHaveBeenCalledTimes(1);
        expect(mockedShuffle).not.toHaveBeenCalled();

        act(() => {
            result.current.retry();
        });
        await waitFor(() => {
            expect(mockedPlay).toHaveBeenCalledTimes(2);
        });
        expect(mockedPlay).toHaveBeenLastCalledWith({
            items: retriedQueue,
            autoplay: true
        });
        await waitFor(() => {
            expect(result.current.status).toBe('idle');
        });
    });

    it('invalidates and aborts an older request after the genre selection changes', async () => {
        let resolveStaleRequest: (items: unknown[]) => void = () => undefined;
        const stalePromise = new Promise<unknown[]>(resolve => {
            resolveStaleRequest = resolve;
        });
        mockedFetchShuffleItems.mockImplementationOnce(() => stalePromise as never);

        const initialSettings = createSettings([ 'Rock', 'Jazz' ]);
        const updatedSettings = createSettings([ 'Jazz', 'Blues' ]);
        const { result, rerender } = renderShuffleHook({ settings: initialSettings });

        act(() => {
            result.current.shuffle();
        });
        const firstRequestArgs = mockedFetchShuffleItems.mock.calls[0][0];
        const firstSignal = firstRequestArgs.signal as AbortSignal;
        expect(firstSignal.aborted).toBe(false);

        rerender({
            currentSettings: updatedSettings,
            currentHasFilters: true
        });

        await waitFor(() => {
            expect(firstSignal.aborted).toBe(true);
        });

        await act(async () => {
            resolveStaleRequest([ { Id: 'stale' } ]);
            await stalePromise;
        });
        expect(mockedPlay).not.toHaveBeenCalled();

        mockedFetchShuffleItems.mockResolvedValueOnce([ { Id: 'fresh' } ] as never);
        act(() => {
            result.current.shuffle();
        });

        await waitFor(() => {
            expect(mockedPlay).toHaveBeenCalledTimes(1);
        });
        expect(mockedPlay).toHaveBeenCalledWith({
            items: [ { Id: 'fresh' } ],
            autoplay: true
        });
        expect(mockedFetchShuffleItems.mock.calls.at(-1)?.[0].libraryViewSettings).toBe(updatedSettings);
    });
});

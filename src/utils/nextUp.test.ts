import { describe, expect, it } from 'vitest';

import { getLibraryScopeId, getNextUpListUrl, withLibraryScope } from './nextUp';

describe('getLibraryScopeId', () => {
    it('prefers topParentId over parentId', () => {
        expect(getLibraryScopeId({ topParentId: 'library-a', parentId: 'library-b' })).toBe('library-a');
    });

    it('falls back to parentId', () => {
        expect(getLibraryScopeId({ parentId: 'library-b' })).toBe('library-b');
    });

    it('ignores empty and placeholder values', () => {
        expect(getLibraryScopeId({ topParentId: 'null', parentId: 'undefined', libraryId: '' })).toBeUndefined();
    });

    it('reads URLSearchParams', () => {
        const params = new URLSearchParams('topParentId=library-a&parentId=library-b');
        expect(getLibraryScopeId(params)).toBe('library-a');
    });
});

describe('getNextUpListUrl', () => {
    it('keeps the library id in the URL', () => {
        expect(getNextUpListUrl('server', 'library-a')).toBe(
            '#/list?type=nextup&serverId=server&parentId=library-a&topParentId=library-a'
        );
    });

    it('does not invent a library id', () => {
        expect(getNextUpListUrl('server')).toBe('#/list?type=nextup&serverId=server');
    });
});

describe('withLibraryScope', () => {
    it('appends the scope to an existing URL', () => {
        expect(withLibraryScope('#/list?type=nextup&serverId=server', 'library-a')).toBe(
            '#/list?type=nextup&serverId=server&parentId=library-a&topParentId=library-a'
        );
    });

    it('does not duplicate existing scope parameters', () => {
        expect(withLibraryScope('#/list?type=nextup&parentId=library-a&topParentId=library-a', 'library-a')).toBe(
            '#/list?type=nextup&parentId=library-a&topParentId=library-a'
        );
    });
});

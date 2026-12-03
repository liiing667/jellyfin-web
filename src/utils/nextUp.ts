/**
 * Helpers for keeping track of the library a Next Up entry belongs to.
 *
 * Next Up can contain the same series in multiple libraries (for example two separate
 * TV libraries that both contain "Doctor Who"). The library id is therefore part of the
 * identity of a Next Up entry and must travel with the entry URL instead of being
 * inferred from a title or an episode number.
 */

export type LibraryScopeParams = URLSearchParams | Record<string, unknown> | null | undefined;

const INVALID_SCOPE_VALUES = new Set([ '', 'null', 'undefined' ]);

const getParam = (params: LibraryScopeParams, name: string): unknown => {
    if (!params) {
        return undefined;
    }

    if (params instanceof URLSearchParams) {
        return params.get(name);
    }

    return params[name];
};

/**
 * Returns the explicitly provided library scope id, if any.
 *
 * The modern library UI uses `topParentId` for the current library while the legacy
 * list controller uses `parentId`. Both are accepted, but an unrecognised/empty value
 * is never treated as a library id.
 */
export const getLibraryScopeId = (params: LibraryScopeParams): string | undefined => {
    const value = getParam(params, 'topParentId')
        ?? getParam(params, 'parentId')
        ?? getParam(params, 'libraryId');

    if (typeof value !== 'string') {
        return undefined;
    }

    const trimmed = value.trim();
    if (INVALID_SCOPE_VALUES.has(trimmed.toLowerCase())) {
        return undefined;
    }

    return trimmed;
};

/**
 * Builds the route for the Next Up list.
 *
 * When a library id is provided it is included in the URL so that it survives a page
 * refresh and can be used by the list controller to scope the request. It is written
 * under both parameter names used by the legacy and modern layouts.
 */
export const getNextUpListUrl = (serverId?: string | null, libraryId?: string | null) => {
    let url = '#/list?type=nextup';

    if (serverId) {
        url += '&serverId=' + encodeURIComponent(serverId);
    }

    if (libraryId) {
        url += '&parentId=' + encodeURIComponent(libraryId);
        url += '&topParentId=' + encodeURIComponent(libraryId);
    }

    return url;
};

/**
 * Appends library scope to an existing list URL without changing its other parameters.
 */
export const withLibraryScope = (url: string, libraryId?: string | null) => {
    if (!libraryId) {
        return url;
    }

    let scopedUrl = url;
    if (!/[?&]parentId=/.test(scopedUrl)) {
        scopedUrl += (scopedUrl.includes('?') ? '&' : '?') + 'parentId=' + encodeURIComponent(libraryId);
    }
    if (!/[?&]topParentId=/.test(scopedUrl)) {
        scopedUrl += (scopedUrl.includes('?') ? '&' : '?') + 'topParentId=' + encodeURIComponent(libraryId);
    }

    return scopedUrl;
};

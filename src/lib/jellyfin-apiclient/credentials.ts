/**
 * Storage-backed credential provider.
 *
 * Unlike the cached `Credentials` implementation from jellyfin-apiclient,
 * every read is served from (and every write goes straight to) localStorage.
 * This keeps a single shared credential state between tabs and ensures that
 * token rotation or sign-out performed in another context is observed
 * immediately instead of being clobbered by a stale in-memory copy.
 */

const CREDENTIALS_KEY = 'jellyfin_credentials';

/** Saved server information persisted in the shared credentials. */
export interface SavedServer {
    Id?: string;
    UserId?: string | null;
    AccessToken?: string | null;
    ExchangeToken?: string | null;
    [key: string]: unknown;
}

/** Shape of the persisted credential state. */
export interface CredentialsData {
    Servers: SavedServer[];
    [key: string]: unknown;
}

/**
 * Reads the current credentials from storage.
 * Always returns a fresh object so callers cannot mutate shared state
 * without explicitly saving it back.
 */
function readCredentials(): CredentialsData {
    let credentials: unknown = null;

    try {
        const json = localStorage.getItem(CREDENTIALS_KEY);
        credentials = json ? JSON.parse(json) : null;
    } catch (err) {
        console.error('[SharedCredentials] failed to read saved credentials', err);
    }

    if (!credentials || typeof credentials !== 'object') {
        credentials = {};
    }

    const data = credentials as Partial<CredentialsData>;

    if (!Array.isArray(data.Servers)) {
        data.Servers = [];
    }

    return data as CredentialsData;
}

/**
 * Credential provider API compatible with jellyfin-apiclient's `Credentials`,
 * but backed directly by localStorage so all tabs share the same state.
 */
export class SharedCredentials {
    clear() {
        try {
            localStorage.removeItem(CREDENTIALS_KEY);
        } catch (err) {
            console.error('[SharedCredentials] failed to clear credentials', err);
        }
    }

    /**
     * Gets the current credentials from storage, or saves and returns the
     * given values.
     */
    credentials(values?: CredentialsData): CredentialsData {
        if (values) {
            try {
                localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(values));
            } catch (err) {
                console.error('[SharedCredentials] failed to save credentials', err);
            }
        }

        return readCredentials();
    }

    /**
     * Merges a server into the given list, matching by server id.
     * Existing entries are merged field by field so partial server records
     * (e.g. from server discovery) do not wipe saved fields such as the
     * access token.
     */
    addOrUpdateServer(servers: SavedServer[], server: SavedServer): SavedServer {
        const existing = servers.filter((s) => s.Id === server.Id)[0];

        if (existing) {
            for (const key of Object.keys(server)) {
                existing[key] = server[key];
            }

            return existing;
        }

        servers.push(server);
        return server;
    }
}

export default SharedCredentials;

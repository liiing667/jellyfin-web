import { beforeEach, describe, expect, it } from 'vitest';

import { SharedCredentials, type CredentialsData, type SavedServer } from './credentials';

const CREDENTIALS_KEY = 'jellyfin_credentials';

const serverWithToken = (overrides = {}): SavedServer => ({
    Id: 'server1',
    UserId: 'user1',
    AccessToken: 'token1',
    ...overrides
});

describe('SharedCredentials', () => {
    let provider: SharedCredentials;

    beforeEach(() => {
        localStorage.clear();
        provider = new SharedCredentials();
    });

    it('returns an empty server list when nothing is stored', () => {
        expect(provider.credentials()).toEqual({ Servers: [] });
    });

    it('persists saved credentials to shared storage', () => {
        provider.credentials({ Servers: [ serverWithToken() ] });

        expect(JSON.parse(localStorage.getItem(CREDENTIALS_KEY) || '{}') as CredentialsData)
            .toEqual({ Servers: [ serverWithToken() ] });
    });

    it('shares state between instances like a second tab would see', () => {
        provider.credentials({ Servers: [ serverWithToken() ] });

        // A separate instance (e.g. another tab) must observe the same state.
        const secondTab = new SharedCredentials();
        expect(secondTab.credentials().Servers[0].AccessToken).toBe('token1');

        // A token rotation saved elsewhere must be visible on the next read.
        secondTab.credentials({ Servers: [ serverWithToken({ AccessToken: 'token2' }) ] });
        expect(provider.credentials().Servers[0].AccessToken).toBe('token2');
    });

    it('returns a fresh copy so mutations are not shared until saved', () => {
        provider.credentials({ Servers: [ serverWithToken() ] });

        const credentials = provider.credentials();
        credentials.Servers[0].AccessToken = 'mutated';

        expect(provider.credentials().Servers[0].AccessToken).toBe('token1');
    });

    it('merges partial server records without wiping the saved token', () => {
        provider.credentials({ Servers: [ serverWithToken() ] });

        const credentials = provider.credentials();
        provider.addOrUpdateServer(credentials.Servers, { Id: 'server1', Name: 'Discovered' });
        provider.credentials(credentials);

        const stored = provider.credentials().Servers[0];
        expect(stored.Name).toBe('Discovered');
        expect(stored.AccessToken).toBe('token1');
    });

    it('adds unknown servers instead of merging', () => {
        provider.credentials({ Servers: [ serverWithToken() ] });

        const credentials = provider.credentials();
        provider.addOrUpdateServer(credentials.Servers, serverWithToken({ Id: 'server2' }));

        expect(credentials.Servers).toHaveLength(2);
    });

    it('clears the stored credentials', () => {
        provider.credentials({ Servers: [ serverWithToken() ] });
        provider.clear();

        expect(localStorage.getItem(CREDENTIALS_KEY)).toBeNull();
        expect(provider.credentials()).toEqual({ Servers: [] });
    });

    it('recovers from corrupted storage content', () => {
        localStorage.setItem(CREDENTIALS_KEY, '{invalid json');

        expect(provider.credentials()).toEqual({ Servers: [] });
    });
});

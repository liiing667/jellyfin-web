import createDOMPurify from 'dompurify';
import { getAuthenticationApi } from '@jellyfin/sdk/lib/utils/api/authentication-api';
import { getImageApi } from '@jellyfin/sdk/lib/utils/api/image-api';
import markdownIt from 'markdown-it';

import { getBrandingOptionsQuery } from '@/apps/dashboard/features/branding/api/useBrandingOptions';
import { AppFeature } from 'constants/appFeature';
import { getPublicUsersQuery } from '@/hooks/api/usePublicUsers';
import { getQuickConnectEnabledQuery } from '@/hooks/useQuickConnect';
import { ServerConnections } from 'lib/jellyfin-apiclient';
import { appHost } from 'components/apphost';
import appSettings from 'scripts/settings/appSettings';
import dom from 'utils/dom';
import loading from 'components/loading/loading';
import layoutManager from 'components/layoutManager';
import libraryMenu from 'scripts/libraryMenu';
import browser from 'scripts/browser';
import globalize from 'lib/globalize';
import 'components/cardbuilder/card.scss';
import 'elements/emby-checkbox/emby-checkbox';
import Dashboard from 'utils/dashboard';
import toast from 'components/toast/toast';
import dialogHelper from 'components/dialogHelper/dialogHelper';
import baseAlert from 'components/alert';
import focusManager from 'components/focusManager';
import { getDefaultBackgroundClass } from 'components/cardbuilder/utils/builder';
import { queryClient } from '@/utils/query/queryClient';
import { getKeyName } from 'scripts/keyboardNavigation';
import inputManager from 'scripts/inputManager';

import './login.scss';

const domPurify = createDOMPurify();
domPurify.setConfig({
    // eslint-disable-next-line @typescript-eslint/naming-convention, sonarjs/regex-complexity -- DOMPurify config option; customizes its default regex
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|callto|cid|xmpp|matrix|tg|whatsapp|signal|ircs?):|[^a-z]|[a-z+.-]+(?:[^-a-z+.:]|$))/i
});

const enableFocusTransform = !browser.slow && !browser.edge;

/**
 * Elements that can be reached using keyboard or remote navigation on the login page.
 * The order is the same as the visual order of the controls.
 */
const loginFocusableSelector = [
    '#txtManualName',
    '#txtManualPassword',
    '.chkRememberLogin',
    '.manualLoginForm .button-submit',
    '.btnCancel',
    '#divUsers .card',
    '.btnManual',
    '.btnQuick',
    '.btnForgotPassword',
    '.btnSelectServer'
].join(', ');

/**
 * Determine whether an element can currently be focused. This intentionally does not rely on
 * `offsetParent`, because the login page is rendered in layouts (and test environments) where
 * that property is not reliable.
 *
 * @param {HTMLElement|null|undefined} element The element to check.
 * @returns {boolean} Whether the element is visible and focusable.
 */
function isFocusable(element) {
    if (!element || element.disabled) {
        return false;
    }

    if (element.getAttribute('tabindex') === '-1'
        || element.getAttribute('aria-hidden') === 'true'
        || element.hasAttribute('hidden')) {
        return false;
    }

    let current = element;
    while (current && current !== document.documentElement) {
        if (current.classList?.contains('hide')
            || current.getAttribute?.('aria-hidden') === 'true'
            || current.hasAttribute?.('hidden')) {
            return false;
        }

        const style = window.getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden') {
            return false;
        }

        current = current.parentElement;
    }

    return true;
}

/**
 * Get all currently visible login controls in navigation order.
 *
 * @param {HTMLElement} context The login page.
 * @returns {HTMLElement[]} The visible login controls.
 */
function getLoginFocusElements(context) {
    return Array.from(context.querySelectorAll(loginFocusableSelector)).filter(isFocusable);
}

/**
 * Focus an element if it is currently visible.
 *
 * @param {HTMLElement|null|undefined} element The element to focus.
 * @returns {boolean} Whether the element was focused.
 */
function focusElement(element) {
    if (!isFocusable(element)) {
        return false;
    }

    focusManager.focus(element);
    return true;
}

/**
 * Focus the first visible login control. User cards are shown before the secondary login
 * methods, and the username field is shown before the other manual login controls, so the first
 * visible control is the natural entry point for both login modes.
 *
 * @param {HTMLElement} context The login page.
 * @returns {HTMLElement|null} The focused element.
 */
function focusInitialElement(context) {
    const element = getLoginFocusElements(context)[0];
    return focusElement(element) ? element : null;
}

/**
 * Make sure the current focus is still on a visible control belonging to the login page. This is
 * used after controls appear or disappear so focus is never left on an element that can no
 * longer be reached.
 *
 * @param {HTMLElement} context The login page.
 */
function ensureFocusInPage(context) {
    const activeElement = document.activeElement;
    if (activeElement && context.contains(activeElement) && isFocusable(activeElement)) {
        return;
    }

    // On TV always provide a focus target. On other layouts only recover focus that was on this
    // page but is now hidden, so pointer users are not given focus unexpectedly.
    if (layoutManager.tv || (activeElement && context.contains(activeElement))) {
        focusInitialElement(context);
    }
}

/**
 * Get the focusable login item containing the active element.
 *
 * @param {HTMLElement[]} elements The visible login controls.
 * @param {HTMLElement|null} activeElement The currently focused element.
 * @returns {HTMLElement|null} The matching login control.
 */
function getActiveLoginItem(elements, activeElement) {
    if (!activeElement) {
        return null;
    }

    return elements.find(element => element === activeElement || element.contains(activeElement)) || null;
}

/**
 * Move focus one control up or down using the login controls' visual order. The geometric
 * navigation used elsewhere in the app can get stuck between the manual login inputs when there
 * is no intermediate element with a usable layout box.
 *
 * User cards keep using the regular spatial navigation so movement inside the card grid remains
 * natural.
 *
 * @param {HTMLElement} context The login page.
 * @param {number} direction -1 for up, 1 for down.
 * @param {HTMLElement} [sourceElement] The element to move focus from.
 * @returns {boolean} Whether focus navigation was handled.
 */
function moveLoginFocus(context, direction, sourceElement) {
    const activeElement = sourceElement || document.activeElement;
    if (!activeElement || !context.contains(activeElement)) {
        return false;
    }

    const elements = getLoginFocusElements(context);
    const activeItem = getActiveLoginItem(elements, activeElement);
    if (!activeItem) {
        return false;
    }

    // Keep the spatial navigation inside the user card grid when it has a layout box. Without
    // one (for example in tests or before the grid has been laid out), use the ordered list as
    // a fallback so the controls below the grid remain reachable.
    if (activeItem.closest('#divUsers')) {
        const rect = activeItem.getBoundingClientRect();
        if (rect.width || rect.height) {
            return false;
        }
    }

    const currentIndex = elements.indexOf(activeItem);
    const target = elements[currentIndex + direction];
    if (target) {
        focusElement(target);
    }

    return true;
}

/**
 * Handle vertical keyboard/remote navigation on the login page. Horizontal navigation and text
 * cursor movement are left untouched.
 *
 * @param {KeyboardEvent} event The keydown event.
 * @param {HTMLElement} context The login page.
 * @returns {boolean} Whether the event was handled.
 */
function handleLoginNavigation(event, context) {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
        return false;
    }

    const key = getKeyName(event) || event.key;
    let direction = 0;
    if (key === 'ArrowUp') {
        direction = -1;
    } else if (key === 'ArrowDown') {
        direction = 1;
    }

    const sourceElement = event.target instanceof Node && context.contains(event.target)
        ? event.target
        : document.activeElement;
    if (!direction || !moveLoginFocus(context, direction, sourceElement)) {
        return false;
    }

    // Keep focus on the page even at the first/last control instead of letting the generic
    // navigation try to move into a hidden or off-screen element.
    event.preventDefault();
    event.stopPropagation();
    return true;
}

async function authenticateUserByName(page, serverId, url, username, password) {
    loading.show();
    try {
        const api = ServerConnections.getApi(serverId);
        const { data: result } = await getAuthenticationApi(api).authenticateUserByName({
            authenticateUserByName: {
                Username: username,
                Pw: password
            }
        });
        loading.hide();

        onLoginSuccessful(result, url);
    } catch (error) {
        page.querySelector('#txtManualPassword').value = '';
        loading.hide();

        const { response } = error;
        const UnauthorizedOrForbidden = [401, 403];
        if (response && UnauthorizedOrForbidden.includes(response.status)) {
            const messageKey = response.status === 401 ? 'MessageInvalidUser' : 'MessageUnauthorizedUser';
            toast(globalize.translate(messageKey));
            focusAfterLoginError(page);
        } else {
            Dashboard.alert({
                message: globalize.translate('MessageUnableToConnectToServer'),
                title: globalize.translate('HeaderConnectionFailure'),
                callback: () => focusAfterLoginError(page)
            });
            focusAfterLoginError(page);
        }
    }
}

/**
 * Move focus to a useful control after an authentication error. The password field is the most
 * likely place to retry from when a username is available; otherwise focus the first visible
 * login method.
 *
 * @param {HTMLElement} page The login page.
 */
function focusAfterLoginError(page) {
    if (!layoutManager.tv) {
        return;
    }

    const name = page.querySelector('#txtManualName');
    const password = page.querySelector('#txtManualPassword');

    if (name?.value && focusElement(password)) {
        return;
    }

    if (!focusElement(name)) {
        focusInitialElement(page);
    }
}

/**
 * @param {string|undefined} serverId The server ID to authenticate against
 * @param {string} targetUrl The URL to redirect to after authentication
 * @param {HTMLElement} [page] The login page.
 */
async function authenticateQuickConnect(serverId, targetUrl, page) {
    const api = ServerConnections.getApi(serverId);
    const authenticationApi = getAuthenticationApi(api);

    try {
        const { data } = await authenticationApi.initiateQuickConnect();

        if (!data.Secret || !data.Code) {
            console.error('Malformed quick connect response', data);
            return;
        }

        const dialogClosed = baseAlert({
            dialogOptions: {
                id: 'quickConnectAlert'
            },
            title: globalize.translate('QuickConnect'),
            text: globalize.translate('QuickConnectAuthorizeCode', data.Code)
        }).catch(() => { /* dialog closed */ });

        const interval = setInterval(async () => {
            try {
                const { data: state } = await authenticationApi.getQuickConnectState({ secret: data.Secret });
                // If not authenticated, continue polling
                if (!state.Authenticated) return;

                // Authentication successful, clear interval and close dialog
                clearInterval(interval);
                const dlg = document.getElementById('quickConnectAlert');
                if (dlg) {
                    dialogHelper.close(dlg);
                    // NOTE: We need to wait for the dialog to close to avoid a race condition when navigating away
                    await dialogClosed;
                }

                // Retrieve authentication result and trigger callback
                const { data: result } = await authenticationApi.authenticateWithQuickConnect({
                    quickConnectDto: {
                        Secret: data.Secret
                    }
                });
                onLoginSuccessful(result, targetUrl);
            } catch (e) {
                // Authentication failed, clear interval and close dialog
                clearInterval(interval);
                const dlg = document.getElementById('quickConnectAlert');
                if (dlg) {
                    dialogHelper.close(dlg);
                    // NOTE: We need to wait for the dialog to close to avoid a race condition when navigating away
                    await dialogClosed;
                }

                Dashboard.alert({
                    message: globalize.translate('QuickConnectDeactivated'),
                    title: globalize.translate('HeaderError'),
                    callback: () => focusQuickConnect(page)
                });

                console.error('Unable to login with quick connect', e);
            }
        }, 5000);
    } catch (e) {
        console.error('Quick connect error: ', e);
        Dashboard.alert({
            message: globalize.translate('QuickConnectNotActive'),
            title: globalize.translate('HeaderError'),
            callback: () => focusQuickConnect(page)
        });
    }
}

/**
 * Focus the Quick Connect button after a Quick Connect error so the user is returned to a
 * reachable login method.
 *
 * @param {HTMLElement|undefined} page The login page.
 */
function focusQuickConnect(page) {
    if (!layoutManager.tv || !page) {
        return;
    }

    if (!focusElement(page.querySelector('.btnQuick'))) {
        focusInitialElement(page);
    }
}

/**
 * @param {import('@jellyfin/sdk/lib/generated-client/models/authentication-result').AuthenticationResult} result The authentication result of the logged in user.
 * @param {string} url The target URL to navigate to after login.
 */
async function onLoginSuccessful(result, url) {
    const serverId = result.ServerId;
    if (!serverId) throw new Error('serverId is required');
    // Update the state of the legacy ApiClient
    const apiClient = ServerConnections.getOrCreateApiClient(serverId);
    await apiClient.onAuthenticated(apiClient, result);
    ServerConnections.setLocalApiClient(apiClient);

    // Navigate to the target URL or the default home page
    Dashboard.navigate(url || 'home');
}

function showManualForm(context, showCancel, focusPassword) {
    context.querySelector('.chkRememberLogin').checked = appSettings.enableAutoLogin();
    context.querySelector('.manualLoginForm').classList.remove('hide');
    context.querySelector('.visualLoginForm').classList.add('hide');
    context.querySelector('.btnManual').classList.add('hide');

    if (focusPassword) {
        focusElement(context.querySelector('#txtManualPassword'));
    } else {
        focusElement(context.querySelector('#txtManualName'));
    }

    if (showCancel) {
        context.querySelector('.btnCancel').classList.remove('hide');
    } else {
        context.querySelector('.btnCancel').classList.add('hide');
    }
}

function loadUserList(context, serverId, users) {
    let html = '';

    for (const user of users) {
        // TODO move card creation code to Card component
        let cssClass = 'card squareCard scalableCard squareCard-scalable';

        if (layoutManager.tv) {
            cssClass += ' show-focus';

            if (enableFocusTransform) {
                cssClass += ' show-animation';
            }
        }

        const cardBoxCssClass = 'cardBox cardBox-bottompadded';
        html += '<button type="button" class="' + cssClass + '">';
        html += '<div class="' + cardBoxCssClass + '">';
        html += '<div class="cardScalable">';
        html += '<div class="cardPadder cardPadder-square"></div>';
        html += `<div class="cardContent" data-haspw="${user.HasPassword}" data-username="${user.Name}" data-userid="${user.Id}">`;

        const api = ServerConnections.getApi(serverId);
        const dpr = window?.devicePixelRatio || 1;
        const imgUrl = api ?
            getImageApi(api).getUserImageUrl(user, { width: Math.round(300 * dpr) }) :
            undefined;
        if (imgUrl) {
            html += '<div class="cardImageContainer coveredImage" style="background-image:url(\'' + imgUrl + "');\"></div>";
        } else {
            html += `<div class="cardImage flex align-items-center justify-content-center ${getDefaultBackgroundClass()}">`;
            html += '<span class="material-icons cardImageIcon person" aria-hidden="true"></span>';
            html += '</div>';
        }

        html += '</div>';
        html += '</div>';
        html += '<div class="cardFooter visualCardBox-cardFooter">';
        html += '<div class="cardText singleCardText cardTextCentered">' + user.Name + '</div>';
        html += '</div>';
        html += '</div>';
        html += '</button>';
    }

    context.querySelector('#divUsers').innerHTML = html;
}

export default function (view, params) {
    function getTargetUrl() {
        if (params.url) {
            try {
                return decodeURIComponent(params.url);
            } catch (err) {
                console.warn('[LoginPage] unable to decode url param', params.url, err);
            }
        }

        return '/home';
    }

    function showVisualForm() {
        const previousActiveElement = document.activeElement;

        view.querySelector('.visualLoginForm').classList.remove('hide');
        view.querySelector('.manualLoginForm').classList.add('hide');
        view.querySelector('.btnManual').classList.remove('hide');

        // On TV the first user card is always the entry point. On other layouts only move focus
        // when it was on a manual form control that has just been hidden, so pointer users keep
        // their current behavior.
        if (layoutManager.tv
            || (view.contains(previousActiveElement) && !isFocusable(previousActiveElement))) {
            focusInitialElement(view);
        }
    }

    view.querySelector('#divUsers').addEventListener('click', function (e) {
        const card = dom.parentWithClass(e.target, 'card');
        const cardContent = card ? card.querySelector('.cardContent') : null;

        if (cardContent) {
            const context = view;
            const id = cardContent.getAttribute('data-userid');
            const name = cardContent.getAttribute('data-username');
            const haspw = cardContent.getAttribute('data-haspw');

            if (id === 'manual') {
                context.querySelector('#txtManualName').value = '';
                showManualForm(context, true);
            } else if (haspw == 'false') {
                authenticateUserByName(context, params.serverid, getTargetUrl(), name, '');
            } else {
                context.querySelector('#txtManualName').value = name;
                context.querySelector('#txtManualPassword').value = '';
                showManualForm(context, true, true);
            }
        }
    });
    view.querySelector('.manualLoginForm').addEventListener('submit', function (e) {
        appSettings.enableAutoLogin(view.querySelector('.chkRememberLogin').checked);
        authenticateUserByName(view, params.serverid, getTargetUrl(), view.querySelector('#txtManualName').value, view.querySelector('#txtManualPassword').value);
        e.preventDefault();
        return false;
    });
    view.querySelector('.btnForgotPassword').addEventListener('click', function () {
        Dashboard.navigate('forgotpassword');
    });
    view.querySelector('.btnCancel').addEventListener('click', showVisualForm);
    view.querySelector('.btnQuick').addEventListener('click', function () {
        authenticateQuickConnect(params.serverid, getTargetUrl(), view);
        return false;
    });
    view.querySelector('.btnManual').addEventListener('click', function () {
        view.querySelector('#txtManualName').value = '';
        showManualForm(view, true);
    });
    view.querySelector('.btnSelectServer').addEventListener('click', function () {
        Dashboard.selectServer();
    });
    view.addEventListener('keydown', function (e) {
        handleLoginNavigation(e, view);
    });
    inputManager.on(view, function (e) {
        let direction = 0;
        if (e.detail?.command === 'up') {
            direction = -1;
        } else if (e.detail?.command === 'down') {
            direction = 1;
        }

        if (direction && moveLoginFocus(view, direction, e.target)) {
            e.preventDefault();
        }
    });

    view.addEventListener('viewshow', function () {
        loading.show();
        libraryMenu.setTransparentMenu(true);

        if (!appHost.supports(AppFeature.MultiServer)) {
            view.querySelector('.btnSelectServer').classList.add('hide');
        }

        // Give TV users something focusable immediately, even if the network requests below
        // take a while to complete.
        ensureFocusInPage(view);

        const api = ServerConnections.getApi(params.serverid);

        queryClient.query(getQuickConnectEnabledQuery(api))
            .then(enabled => {
                if (enabled === true) {
                    view.querySelector('.btnQuick').classList.remove('hide');
                    ensureFocusInPage(view);
                }
            })
            .catch(() => {
                console.debug('Failed to get QuickConnect status');
                ensureFocusInPage(view);
            });

        queryClient.query(getPublicUsersQuery(api)).then(users => {
            if (users.length) {
                loadUserList(view, params.serverid, users);
                showVisualForm();
            } else {
                view.querySelector('#txtManualName').value = '';
                showManualForm(view, false, false);
            }
        }).catch(error => {
            // A failed request must not leave the page without any usable login controls. Fall
            // back to the manual login form, which works without fetching the public user list.
            console.error('[LoginPage] failed to load public users', error);
            view.querySelector('#txtManualName').value = '';
            showManualForm(view, false, false);
        }).finally(() => {
            loading.hide();
        });

        queryClient.query(getBrandingOptionsQuery(api)).then(options => {
            const loginDisclaimer = view.querySelector('.loginDisclaimer');

            // eslint-disable-next-line sonarjs/disabled-auto-escaping
            loginDisclaimer.innerHTML = domPurify.sanitize(markdownIt({ html: true }).render(options.LoginDisclaimer || ''));

            for (const elem of loginDisclaimer.querySelectorAll('a')) {
                elem.rel = 'noopener noreferrer';
                elem.target = '_blank';
                elem.classList.add('button-link');
                elem.setAttribute('is', 'emby-linkbutton');

                if (layoutManager.tv) {
                    // Disable links navigation on TV
                    elem.tabIndex = -1;
                }
            }
        });
    });
    view.addEventListener('viewhide', function () {
        libraryMenu.setTransparentMenu(false);
    });
}

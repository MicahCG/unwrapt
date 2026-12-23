import assert from 'node:assert/strict';
import test from 'node:test';

const memory = new Map<string, string>();

const localStorageMock = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memory.set(key, value);
  },
  removeItem: (key: string) => {
    memory.delete(key);
  },
};

const sessionMemory = new Map<string, string>();
const sessionStorageMock = {
  getItem: (key: string) => sessionMemory.get(key) ?? null,
  setItem: (key: string, value: string) => {
    sessionMemory.set(key, value);
  },
  removeItem: (key: string) => {
    sessionMemory.delete(key);
  },
};

function defineGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function installWindow(search: string, extras: Record<string, unknown> = {}) {
  memory.clear();
  sessionMemory.clear();
  const location = {
    hostname: 'www.unwrapt.io',
    pathname: '/',
    search,
    hash: '',
    origin: 'https://www.unwrapt.io',
  };
  const navigatorMock = { globalPrivacyControl: false };
  defineGlobal('window', {
    localStorage: localStorageMock,
    sessionStorage: sessionStorageMock,
    location,
    history: {
      replaceState: (_state: unknown, _title: string, url: string) => {
        const next = new URL(url, 'https://www.unwrapt.io');
        location.pathname = next.pathname;
        location.search = next.search;
        location.hash = next.hash;
      },
    },
    ...extras,
  });
  defineGlobal('document', { referrer: '' });
  defineGlobal('navigator', navigatorMock);
}

test('analyticsAllowed is false when the visitor opted out or GPC is on', async () => {
  installWindow('');
  const { analyticsAllowed } = await import('./productAnalytics.ts');
  assert.equal(analyticsAllowed(), true);

  memory.set('unwrapt_analytics_opt_out', 'true');
  assert.equal(analyticsAllowed(), false);

  memory.delete('unwrapt_analytics_opt_out');
  (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl = true;
  assert.equal(analyticsAllowed(), false);
});

test('captureAttribution stores UTMs and only whether fbclid was present', async () => {
  installWindow('?utm_source=meta&utm_campaign=launch&fbclid=abc123');
  const { captureAttribution, getAttributionProperties } = await import('./productAnalytics.ts');
  captureAttribution();
  const properties = getAttributionProperties();
  assert.equal(properties.utm_source, 'meta');
  assert.equal(properties.utm_campaign, 'launch');
  assert.equal(properties.fbclid_present, true);
  assert.equal('fbclid' in properties, false);
});

test('appEntryUrl carries UTMs and uid onto the app origin', async () => {
  installWindow('?utm_source=meta&utm_medium=paid');
  const { appEntryUrl, getAnonymousId } = await import('./productAnalytics.ts');
  const href = appEntryUrl('https://app.unwrapt.io');
  const url = new URL(href);
  assert.equal(url.origin, 'https://app.unwrapt.io');
  assert.equal(url.searchParams.get('utm_source'), 'meta');
  assert.equal(url.searchParams.get('utm_medium'), 'paid');
  assert.equal(url.searchParams.get('uid'), getAnonymousId());
});

test('the Meta Pixel stays unloaded when the id is empty or analytics is blocked', async () => {
  installWindow('');
  const { getMetaPixelId, shouldLoadMetaPixel } = await import('./metaPixel.ts');
  assert.equal(getMetaPixelId(), '');
  assert.equal(shouldLoadMetaPixel(), false);

  memory.set('unwrapt_analytics_opt_out', 'true');
  assert.equal(shouldLoadMetaPixel(), false);
});

test('the Meta Pixel stays off in the native app even when an id is configured', async () => {
  const { canLoadMetaPixel } = await import('./metaPixel.ts');
  assert.equal(canLoadMetaPixel('1234567890', true, false), true);
  assert.equal(canLoadMetaPixel('1234567890', true, true), false);
  assert.equal(canLoadMetaPixel('', true, false), false);
  assert.equal(canLoadMetaPixel('1234567890', false, false), false);
});

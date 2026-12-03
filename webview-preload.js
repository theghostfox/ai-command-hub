const { webFrame } = require('electron');

const chromeVer = process.versions.chrome || '134.0.0.0';
const chromeMajor = chromeVer.split('.')[0];
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0';
const CLEAN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVer} Safari/537.36`;
const disableWebAuthn = !process.argv.includes('--aihub-allow-webauthn');

const injection = `
(function() {
  try {
    const isGoogleSignin = location.hostname === 'accounts.google.com';
    const cleanUA = ${JSON.stringify(CLEAN_UA)};
    const firefoxUA = ${JSON.stringify(FIREFOX_UA)};
    const major = ${JSON.stringify(chromeMajor)};
    const fullVer = ${JSON.stringify(chromeVer)};
    const blockWebAuthn = ${JSON.stringify(disableWebAuthn)};

    // 1. navigator.webdriver entfernen
    Object.defineProperty(Navigator.prototype, 'webdriver', {
      get: () => undefined,
      configurable: true
    });

    // 2. User-Agent & UserAgentData konsistent zu HTTP-Headern halten
    Object.defineProperty(Navigator.prototype, 'userAgent', {
      get: () => (isGoogleSignin ? firefoxUA : cleanUA),
      configurable: true
    });

    if (isGoogleSignin) {
      Object.defineProperty(Navigator.prototype, 'userAgentData', {
        get: () => undefined,
        configurable: true
      });
    } else if ('userAgentData' in navigator) {
      const brands = [
        { brand: 'Google Chrome', version: major },
        { brand: 'Chromium', version: major },
        { brand: 'Not_A Brand', version: '24' }
      ];
      const fullBrands = [
        { brand: 'Google Chrome', version: fullVer },
        { brand: 'Chromium', version: fullVer },
        { brand: 'Not_A Brand', version: '24.0.0.0' }
      ];
      const fakeUAData = {
        brands,
        mobile: false,
        platform: 'Windows',
        toJSON: () => ({ brands, mobile: false, platform: 'Windows' }),
        getHighEntropyValues: async () => ({
          architecture: 'x86',
          bitness: '64',
          brands,
          fullVersionList: fullBrands,
          mobile: false,
          model: '',
          platform: 'Windows',
          platformVersion: '15.0.0',
          uaFullVersion: fullVer
        })
      };
      Object.defineProperty(Navigator.prototype, 'userAgentData', {
        get: () => fakeUAData,
        configurable: true
      });
    }

    // 3. Defekten Windows-USB-Sicherheitsschluessel-Dialog (unsignierte Electron-App) verhindern
    if (blockWebAuthn && typeof window.PublicKeyCredential !== 'undefined') {
      try {
        window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(false);
        window.PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
      } catch {}
    }
  } catch {}
})();
`;

try {
  webFrame.executeJavaScript(injection);
} catch {}

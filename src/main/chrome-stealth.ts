import type { Session } from 'electron';
import { browserStore } from './store';

const attachedSessions = new WeakSet<Session>();

export function getChromeFullVersion(): string {
  return process.versions.chrome || '134.0.0.0';
}

export function getChromeMajorVersion(): string {
  return getChromeFullVersion().split('.')[0] || '134';
}

export function getCleanChromeUserAgent(): string {
  const major = getChromeMajorVersion();
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

function findHeaderKey(headers: Record<string, unknown>, lowerTarget: string): string | undefined {
  return Object.keys(headers).find((k) => k.toLowerCase() === lowerTarget);
}

export function attachSessionCompatibility(ses: Session): void {
  if (attachedSessions.has(ses)) return;
  attachedSessions.add(ses);

  const cleanUa = getCleanChromeUserAgent();
  const major = getChromeMajorVersion();
  const full = getChromeFullVersion();
  const secChUa = `"Not A(Brand";v="99", "Google Chrome";v="${major}", "Chromium";v="${major}"`;
  const secChUaFull = `"Not A(Brand";v="99.0.0.0", "Google Chrome";v="${full}", "Chromium";v="${full}"`;

  ses.setUserAgent(cleanUa);

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };

    const uaKey = findHeaderKey(headers, 'user-agent') || 'User-Agent';
    const curUa = String(headers[uaKey] || '');
    if (!curUa || /Electron\/|kanso-browser\//i.test(curUa)) {
      headers[uaKey] = cleanUa;
    }

    const chUaKey = findHeaderKey(headers, 'sec-ch-ua') || 'Sec-CH-UA';
    headers[chUaKey] = secChUa;

    const chMobKey = findHeaderKey(headers, 'sec-ch-ua-mobile') || 'Sec-CH-UA-Mobile';
    headers[chMobKey] = '?0';

    const chPlatKey = findHeaderKey(headers, 'sec-ch-ua-platform') || 'Sec-CH-UA-Platform';
    headers[chPlatKey] = '"Windows"';

    const chFullKey = findHeaderKey(headers, 'sec-ch-ua-full-version-list');
    if (chFullKey) {
      headers[chFullKey] = secChUaFull;
    }

    callback({ requestHeaders: headers });
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    if (
      !browserStore.getSettings().openPdfInline ||
      (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') ||
      !details.responseHeaders
    ) {
      callback({ cancel: false });
      return;
    }

    const headers = { ...details.responseHeaders };
    const ctKey = findHeaderKey(headers, 'content-type');
    const cdKey = findHeaderKey(headers, 'content-disposition');

    const ctVal = ctKey ? String(headers[ctKey]?.[0] || '').toLowerCase() : '';
    let isPdfUrl = false;
    try {
      isPdfUrl = new URL(details.url).pathname.toLowerCase().endsWith('.pdf');
    } catch {
      isPdfUrl = false;
    }

    const isPdf =
      ctVal.includes('application/pdf') ||
      (isPdfUrl && (ctVal === '' || ctVal.includes('application/octet-stream')));

    if (isPdf && cdKey) {
      const cdArr = headers[cdKey];
      if (Array.isArray(cdArr) && cdArr.length > 0 && /^\s*attachment/i.test(cdArr[0])) {
        headers[cdKey] = [cdArr[0].replace(/^\s*attachment/i, 'inline')];
        if (ctKey && ctVal.includes('application/octet-stream')) {
          headers[ctKey] = ['application/pdf'];
        }
        callback({ cancel: false, responseHeaders: headers });
        return;
      }
    }

    callback({ cancel: false });
  });
}

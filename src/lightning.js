// Live lightning strikes from the Blitzortung.org community network.
//
// Blitzortung has no REST API: its public map streams strikes over a WebSocket
// and each frame is LZW-compressed JSON. The data is free for non-commercial
// use — keep the Blitzortung.org attribution visible in the UI.
//
// Frame format (pinned to the public map's client):
//   connect to one of the mirrors, send {"a":111}, receive compressed frames.
//   A decoded frame is one strike: { lat, lon, time (ns since epoch), pol, ... }

const ENDPOINTS = [
  'wss://ws1.blitzortung.org/',
  'wss://ws2.blitzortung.org/',
  'wss://ws7.blitzortung.org/',
  'wss://ws8.blitzortung.org/',
];

const SUBSCRIBE = JSON.stringify({ a: 111 });

// LZW-variant decompression used by the Blitzortung web client.
export function decodeFrame(input) {
  if (!input) return '';
  const chars = Array.from(String(input));
  if (chars.length === 0) return '';

  const dict = {};
  let currChar = chars[0];
  let oldPhrase = currChar;
  let code = 256;
  const out = [currChar];

  for (let i = 1; i < chars.length; i++) {
    const cc = chars[i].codePointAt(0);
    let phrase;
    if (cc < 256) phrase = chars[i];
    else if (dict[cc] !== undefined) phrase = dict[cc];
    else phrase = oldPhrase + currChar;

    out.push(phrase);
    currChar = phrase.charAt(0);
    dict[code] = oldPhrase + currChar;
    code++;
    oldPhrase = phrase;
  }
  return out.join('');
}

const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;
const EARTH_KM = 6371;

export function distanceKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearingDeg(lat1, lon1, lat2, lon2) {
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function compass(deg) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

// Connect to the strike stream. Returns a stop() function.
// onStrike({ lat, lon, time, pol }) — time is milliseconds since the epoch.
// onStatus('connecting' | 'live' | 'offline')
export function connectLightning({ onStrike, onStatus }) {
  let ws = null;
  let idx = 0;
  let attempt = 0;
  let retry = null;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    idx++;
    attempt++;
    clearTimeout(retry);
    retry = setTimeout(connect, Math.min(15000, 2000 * attempt));
  };

  function connect() {
    if (stopped) return;
    onStatus && onStatus('connecting');
    try {
      ws = new WebSocket(ENDPOINTS[idx % ENDPOINTS.length]);
    } catch (e) {
      schedule();
      return;
    }

    ws.onopen = () => {
      attempt = 0;
      onStatus && onStatus('live');
      try { ws.send(SUBSCRIBE); } catch (e) { /* socket closed */ }
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const s = JSON.parse(decodeFrame(ev.data));
        if (s && typeof s.lat === 'number' && typeof s.lon === 'number') {
          onStrike({
            lat: s.lat,
            lon: s.lon,
            time: typeof s.time === 'number' ? Math.round(s.time / 1e6) : Date.now(),
            pol: s.pol || 0,
          });
        }
      } catch (e) { /* not a strike frame */ }
    };

    ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
    ws.onclose = () => {
      onStatus && onStatus('offline');
      schedule();
    };
  }

  connect();

  return () => {
    stopped = true;
    clearTimeout(retry);
    try { ws && ws.close(); } catch (e) { /* ignore */ }
  };
}

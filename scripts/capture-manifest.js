'use strict';
// Usage on device: node /tmp/capture-manifest.js <trackId>  > dash-manifest-real.xml
const fs = require('fs');
const cfg = JSON.parse(fs.readFileSync('/data/configuration/music_service/tidal/config.json', 'utf8'));
const token = cfg.access_token.value;
const cc = cfg.country_code.value || 'US';
const id = process.argv[2] || '317688866';
(async () => {
  const url = 'https://api.tidal.com/v1/tracks/' + id + '/playbackinfopostpaywall?playbackmode=STREAM&assetpresentation=FULL&audioquality=HI_RES_LOSSLESS&countryCode=' + cc;
  const res = await fetch(url, { headers: { authorization: 'Bearer ' + token, 'x-tidal-client-version': '2025.7.16' } });
  if (!res.ok) { console.error('HTTP ' + res.status, await res.text()); process.exit(1); }
  const json = await res.json();
  if (!/dash/.test(json.manifestMimeType)) { console.error('not DASH: ' + json.manifestMimeType); process.exit(1); }
  process.stdout.write(Buffer.from(json.manifest, 'base64').toString('utf8'));
})();

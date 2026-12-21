import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
// Retain the diagnostic buffer in this test assembly only.
const source=readFileSync('../../../Unity/Assets/Player/CampaignSession.cs','utf8');
assert.equal(source.split('scratch.RemoveAll();').length,2);
writeFileSync(process.argv[2],source.replace('scratch.RemoveAll();','global::Probe.Record(w,scratch); scratch.RemoveAll();'));

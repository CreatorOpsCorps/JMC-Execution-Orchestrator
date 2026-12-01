import {byteCount} from './context.mjs';
export function compareContext(raw,packet,{measure=byteCount,unit='utf8_bytes'}={}){const baseline=measure(JSON.stringify(raw)),optimized=measure(JSON.stringify(packet));return {unit,baseline,optimized,saved:baseline-optimized,reduction:baseline?(baseline-optimized)/baseline:0};}

// source-verify / lib / args.mjs: tiny CLI argument helpers
export const arg = (name, dflt, argv = process.argv) => { const a = argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : dflt; };
export const flag = (name, argv = process.argv) => argv.includes(`--${name}`);
export const list = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : null);

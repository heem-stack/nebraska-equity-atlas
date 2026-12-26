import { download } from './download.mjs';
const B = 'https://nces.ed.gov/ccd/';
const urls = [
 'data/zip/SDF101a_txt.zip','data/txt/sdf101alayout.txt','data/zip/sdf11_1a_txt.zip','data/txt/sdf11_1a_layout.txt','data/zip/sdf121a.zip','data/txt/sdf121alayout.txt',
 'data/zip/sdf13_1a.zip','data/txt/sdf13_1a_layout.txt','data/zip/sdf14_1a_flat.zip','data/txt/sdf14_1a_layout.txt','data/zip/sdf15_1a.zip','data/txt/sdf15_1a_layout.txt',
 'data/zip/Sdf16_1a.zip','data/zip/sdf17_1a.zip','data/txt/sdf17_1a_layout.txt','data/zip/sdf18_1a.zip','data/txt/sdf18_1a_layout.txt','data/zip/sdf19_2a.zip','data/txt/sdf19_2a_layout.txt',
 'data/zip/sdf20_2a_txt.zip','data/txt/sdf20_2a_layout.txt','data/zip/sdf21_2a_txt.zip','data/txt/sdf21_2a_layout.txt','data/zip/sdf22_2a_txt.zip','data/txt/sdf22_2a_layout.txt','data/zip/sdf23_2a.zip','data/txt/sdf24_1a.txt',
];
for (const u of urls) { try { const r = await download(B + u, 'f33'); console.log(u, JSON.stringify(r)); } catch (e) { console.log(u, 'ERR', e.message); } await new Promise(r => setTimeout(r, 600)); }

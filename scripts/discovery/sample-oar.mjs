// Throwaway: one request, to read how long the site asks us to wait.
const r = await fetch("https://openagentrank.com/agents/957", { headers: { "User-Agent": "a2acards-crawler/1.0 (+https://a2acards.com)" } });
console.log("status", r.status, JSON.stringify(Object.fromEntries([...r.headers].filter(([k]) => /retry|rate|limit|cache|server|cf-/.test(k)))));
console.log((await r.text()).slice(0, r.status === 200 ? 0 : 500));

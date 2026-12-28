out=$1; mkdir -p $out
export BASE=https://a2acards.com
curl -s --compressed $BASE/registry/directory.json -o dir.json -w "directory.json %{size_download} ttfb %{time_starttransfer} total %{time_total}\n" | cat
case "$ONLY" in p*) node serve.mjs "$GITHUB_WORKSPACE/site/dist" 8099 >/dev/null 2>&1 & SRV=$!; sleep 1; mkdir -p $out/shots; if [ "$ONLY" = papp ]; then node app.mjs http://localhost:8099 $out; else W=${ONLY#p} node parity.mjs https://a2acards.com http://localhost:8099 $out/shots; fi; kill $SRV; exit;; esac
[ "$ONLY" = fm ] && { node fm.mjs $out; exit; }
[ "$ONLY" = console ] && { node console.mjs $BASE $out; exit; }
case "$ONLY" in m*) bash "$GITHUB_WORKSPACE/perf/miss.sh" $out; exit;; esac
mkdir -p $out/html
[ "$ONLY" = home ] && for p in / /directory/ /guides/what-is-a2a/ /validator/ /cards/01010101-ai/ /categories/coding-dev/; do
  n=$(echo $p | tr / _); curl -s --compressed -D $out/html/$n.hdr $BASE$p -o $out/html/$n.html -w "$p http%{http_version} raw %{size_download} dns %{time_namelookup} conn %{time_connect} tls %{time_appconnect} ttfb %{time_starttransfer} total %{time_total}\n" | tee -a $out/net.txt
done
# pick the largest card page among a sample with many skills
BIG=$(node -e 'const d=JSON.parse(require("fs").readFileSync("dir.json"));const e=d.entries.filter(x=>x.skillCount).sort((a,b)=>b.skillCount-a.skillCount)[0];console.log(e.slug);console.error(e.slug,e.skillCount)')
export PAGES="{\"home\":\"/\",\"directory\":\"/directory/\",\"card\":\"/cards/01010101-ai/\",\"cardBig\":\"/cards/$BIG/\",\"category\":\"/categories/coding-dev/\",\"guide\":\"/guides/what-is-a2a/\",\"guides\":\"/guides/\",\"article\":\"/news/2026-12-23-a2a-python-1-4-opentelemetry-required-extensions/\",\"news\":\"/news/\",\"validator\":\"/validator/\",\"submit\":\"/submit/\",\"stats\":\"/stats/\"}"
echo "$PAGES" > $out/pages.json
if [ "$ONLY" = lighthouse ]; then node lh.mjs $BASE $out/lighthouse.jsonl; else
  export PAGES=$(node -e 'const p=JSON.parse(process.env.PAGES);console.log(JSON.stringify({[process.env.ONLY]:p[process.env.ONLY]}))')
  node lab.mjs $BASE $out/lab-$ONLY.jsonl; fi

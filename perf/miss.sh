# cold (edge miss) vs warm latency of static files; each file name fetched twice
out=$1; mkdir -p $out; B=https://a2acards.com
node -e 'const d=JSON.parse(require("fs").readFileSync("dir.json"));const e=d.entries;for(let i=0;i<60;i++)console.log("/cards/"+e[Math.floor(Math.random()*e.length)].slug+"/")' > list
for k in 1 2; do while read p; do curl -s -o /dev/null -D h -w "%{time_starttransfer} %{time_pretransfer}" $B$p > w; echo "$k $(tr -d '\r' < h | awk 'tolower($1)=="cf-cache-status:"{print $2} tolower($1)=="cf-ray:"{split($2,a,"-");print a[2]}' | tr '\n' ' ') $(cat w) $p"; done < list; done > $out/miss-$ONLY.txt

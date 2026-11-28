/ feed.q - synthetic market-data feed handler publishing trade/quote to the tickerplant.
/ Control (via q IPC from faults/lib.sh): .feed.pause[] .feed.resume[] .feed.rate[n]
.feed.syms:`AAPL`MSFT`GOOG`IBM`TSLA;
.feed.rate:"J"$getenv`FEED_RATE; if[null .feed.rate;.feed.rate:20];
.feed.on:1b; .feed.sent:0j; .feed.last:.z.p;
.feed.pause:{.feed.on:0b;.log.i"feed paused"};
.feed.resume:{.feed.on:1b;.log.i"feed resumed"};
.feed.setrate:{.feed.rate:x;.log.i"feed rate changed"};
.feed.h:0N;
.feed.conn:{@[{.feed.h:hopen`$":",getenv`TP_HOST;1b};::;{.log.e"tp connect failed";0b}]};
.feed.tick:{
  if[null .feed.h;if[not .feed.conn[];:()]];
  if[not .feed.on;:()];
  n:.feed.rate; s:n?.feed.syms;
  @[.feed.h;(`.u.upd;`trade;(n#.z.n;s;n?100f;n?1000));{.log.e"publish failed: ",x;.feed.h:0N}];
  @[.feed.h;(`.u.upd;`quote;(n#.z.n;s;n?100f;n?100f;n?500;n?500));{.feed.h:0N}];
  .feed.sent+:n; .feed.last:.z.p};
.z.ts:{.feed.tick[]};
\t 1000
.m.reg[`kdb_feed_rows_sent_total;"rows published";"counter";{`float$.feed.sent}];
.m.reg[`kdb_feed_last_publish_age_seconds;"seconds since last publish";"gauge";{`float$(.z.p-.feed.last)%1000000000}];
.m.reg[`kdb_feed_rate;"effective rows/s (0 when paused)";"gauge";{`float$$[.feed.on;.feed.rate;0]}];
.ops.reg[`feed;{`on`rate`sent`last_publish!(.feed.on;.feed.rate;.feed.sent;.feed.last)}];
.log.i"feed ready";

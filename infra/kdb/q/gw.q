/ gw.q - minimal gateway: .gw.q[`trade;"select ..."] style access is NOT exposed; the gateway tracks in-flight
/ queries and latency so the demo has something to observe. Clients call .gw.run[expr-string].
.gw.rdb:hopen`$":",getenv`RDB_HOST; .gw.hdb:hopen`$":",getenv`HDB_HOST;
.gw.inflight:0j; .gw.total:0j; .gw.lat:0f; .gw.maxlat:0f;
.gw.run:{[e]
  t0:.z.p; .gw.inflight+:1;
  r:@[{(.gw.rdb x;.gw.hdb x)};e;{.log.e"query failed: ",x;()}];
  .gw.inflight-:1; .gw.total+:1;
  d:`float$(.z.p-t0)%1000000; .gw.lat:d; .gw.maxlat|:d;
  if[d>1000f;.log.kv["WARN";"slow query";"ms=",string d]];
  r};
.m.reg[`kdb_gw_inflight_queries;"queries running now";"gauge";{`float$.gw.inflight}];
.m.reg[`kdb_gw_queries_total;"queries served";"counter";{`float$.gw.total}];
.m.reg[`kdb_gw_last_query_ms;"latency of last query";"gauge";{.gw.lat}];
.m.reg[`kdb_gw_max_query_ms;"max latency seen";"gauge";{.gw.maxlat}];
.log.i"gateway ready";

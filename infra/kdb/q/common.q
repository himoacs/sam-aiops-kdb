/ common.q - loaded into every process via QINIT.
/ Gives each process: structured stdout logs, GET /metrics (Prometheus text), GET /ops/<name> (read-only JSON).
/ Process-specific code registers extra metrics with .m.reg and ops views with .ops.reg. No arbitrary eval is exposed.

.proc.name:`$getenv`PROC;
.proc.start:.z.p;

/ ---- structured logging: "<ts> <LEVEL> proc=<p> msg=<m> k=v ..." on stdout (Alloy parses level) ----
.log.w:{[lvl;msg;kv] -1 (string .z.p)," ",lvl," proc=",(string .proc.name)," msg=\"",msg,"\"",$[count kv;" ",kv;""];};
.log.i:{.log.w["INFO";x;""]};
.log.e:{.log.w["ERROR";x;""]};
.log.kv:{.log.w[x;y;z]};

/ ---- metrics registry: name -> (help; type; fn returning float or dict label->float) ----
.m.reg0:()!();
.m.reg:{[n;h;t;f] .m.reg0[n]:(h;t;f);};
.m.render:{
  w:.Q.w[];
  base:(
   ("kdb_up";"1 if the process answers";"gauge";1f);
   ("kdb_uptime_seconds";"process uptime";"gauge";`float$(.z.p-.proc.start)%1000000000);
   ("kdb_mem_used_bytes";".Q.w used";"gauge";`float$w`used);
   ("kdb_mem_heap_bytes";".Q.w heap";"gauge";`float$w`heap);
   ("kdb_mem_peak_bytes";".Q.w peak";"gauge";`float$w`peak);
   ("kdb_mem_limit_bytes";"-w limit (0 = none)";"gauge";`float$w`wmax);
   ("kdb_connections";"open IPC handles";"gauge";`float$count .z.W));
  lines:();
  f:{[p;r] (enlist"# HELP ",r[0]," ",r[1]),(enlist"# TYPE ",r[0]," ",r[2]),enlist r[0],"{proc=\"",p,"\"} ",string r[3]};
  lines:raze f[string .proc.name] each base;
  extra:{[p;n] r:.m.reg0[n]; v:@[r 2;::;{0n}]; (enlist"# HELP ",(string n)," ",r 0),(enlist"# TYPE ",(string n)," ",r 1),$[99h=type v;{[p;n;k;x] (string n),"{proc=\"",p,"\",key=\"",(string k),"\"} ",string x}[p;n]'[key v;value v];enlist(string n),"{proc=\"",p,"\"} ",string v]}[string .proc.name];
  lines,:raze extra each key .m.reg0;
  "\n" sv lines,enlist ""};

/ ---- read-only JSON views ----
.ops.reg0:()!();
.ops.reg:{[n;f] .ops.reg0[n]:f;};
.ops.reg[`status;{`proc`uptime_s`mem`handles!(.proc.name;`long$(.z.p-.proc.start)%1000000000;.Q.w[];count .z.W)}];
/ tickerplant: subscribers + their IPC output queue (.z.W = bytes queued per handle; a growing queue means a slow consumer)
.ops.reg[`subscribers;{if[not `w in key `.u;:()];raze {([]table:(count y)#x;handle:y[;0];queued_bytes:`long$.z.W y[;0])}'[key .u.w;value .u.w]}];
/ tickerplant: journal file and size
.ops.reg[`tplog;{if[not `L in key `.u;:()];`file`bytes!(string .u.L;hcount .u.L)}];
/ rdb/tp in-memory tables: rows and age of newest row
.ops.reg[`tables;{t:tables[];([]table:t;rows:{count value x}each t;last_age_s:{$[(`time in cols value x)&count value x;(`float$.z.n-max (value x)`time)%1e9;0n]}each t)}];

/ ---- HTTP: only /metrics and /ops/<name>; everything else is 404 (the default ?expr handler is replaced) ----
.z.ph:{[x]
  path:first "?" vs first x;
  $[path~"metrics"; .h.hy[`txt;.m.render[]];
    (path like "ops/*") and (`$4_path) in key .ops.reg0; .h.hy[`json;.j.j .ops.reg0[`$4_path][]];
    .h.hn["404 Not Found";`txt;"not found"]]};
.z.pp:{[x] .h.hn["405 Method Not Allowed";`txt;"read-only"]};

/ log connection churn, the usual early sign of trouble
.z.po:{.log.i"handle opened"};
.z.pc:{.log.i"handle closed"};
.log.i"common.q loaded";

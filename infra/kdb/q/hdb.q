/ hdb.q - historical database; loads /data/hdb (empty on day one, populated by the RDB end-of-day save).
system"mkdir -p /data/hdb";
@[{system"l /data/hdb"};::;{.log.e"hdb load failed: ",x}];
.m.reg[`kdb_hdb_tables;"tables loaded";"gauge";{`float$count tables[]}];
.ops.reg[`tables;{([]table:tables[])}];
.log.i"hdb ready";

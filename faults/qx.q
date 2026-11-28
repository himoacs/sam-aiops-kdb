/ one-shot q IPC client for fault scripts: H=host:port E=expression q qx.q -q  (operator tooling only; agents never get this)
h:hopen`$":",getenv`H
r:h getenv`E
if[not (::)~r;show r]
exit 0

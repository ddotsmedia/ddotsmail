#!/usr/bin/env bash
# READ-ONLY inventory of the host. Changes nothing. Run it, read the output, and only then choose anything.
# Re-run immediately before binding ports or creating networks: other projects start and stop.
set -u
echo "== listening TCP ports (we need 4500-4519 free; 465/587 free before the SMTP step)"
ss -tlnp 2>/dev/null | awk 'NR==1 || /:(4[5][0-1][0-9]|465|587)\s/'
echo "== listening UDP ports in the block"
ss -ulnp 2>/dev/null | awk 'NR==1 || /:(4[5][0-1][0-9])\s/'
echo "== containers (all, including stopped) using our names or ports"
docker ps -a --format '{{.Names}}\t{{.Status}}\t{{.Ports}}' | grep -E 'ddotmail|:45[01][0-9]->' || echo "none"
echo "== docker networks and subnets (172.29.0.0/16 must be unused)"
for n in $(docker network ls -q); do docker network inspect "$n" --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}} {{end}}'; done
echo "== volumes with our prefix"
docker volume ls --format '{{.Name}}' | grep '^ddotmail_' || echo "none"
echo "== compose projects"
docker compose ls -a 2>/dev/null | grep -i ddotmail || echo "none"
echo "== nginx server names (hostnames we will add must be absent)"
nginx -T 2>/dev/null | grep -E '^\s*server_name' | sort -u | head -80 || echo "nginx -T not permitted"
echo "== UFW (read-only)"
ufw status numbered 2>/dev/null || echo "ufw status needs root"
echo "== resources"
free -m; df -h /var/lib/docker / | cat

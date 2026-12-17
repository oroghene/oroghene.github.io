#!/usr/bin/env python3
"""Generate theme-aware inline SVG high-level design diagrams for the blog posts.

Usage: python3 tools/hld.py .   (from the repo root; re-running replaces each post's diagram)
Then: node tools/export-diagrams.mjs   (refreshes the PNG copies used by the RSS feed)
"""
import html, re, sys

CW = 7.2   # approx char width of 12px Courier Prime
LW = 6.3   # label char width (10.5px)

class D:
    def __init__(self, key, title, desc, w, h):
        self.key, self.title, self.desc, self.w, self.h = key, title, desc, w, h
        self.nodes, self.groups, self.edges, self.warn = {}, [], [], []

    def group(self, x, y, w, h, title):
        self.groups.append((x, y, w, h, title))

    def node(self, id, x, y, w, h, text, kind="box"):
        lines = text.split("\n")
        for l in lines:
            if len(l) * CW > w - 10:
                self.warn.append(f"{self.key}:{id} '{l}' {len(l)*CW:.0f}px > {w-10}")
        self.nodes[id] = dict(x=x, y=y, w=w, h=h, lines=lines, kind=kind)

    def anchor(self, spec):
        id, side = spec.split(".", 1)
        frac = 0.5
        if len(side) > 1:
            frac = float("0." + side[1:]) if not side[1:].startswith("0.") else float(side[1:])
            side = side[0]
        n = self.nodes[id]
        x, y, w, h = n["x"], n["y"], n["w"], n["h"]
        return {"l": (x, y + h * frac), "r": (x + w, y + h * frac),
                "t": (x + w * frac, y), "b": (x + w * frac, y + h)}[side], side

    def edge(self, a, b, label=None, via=None, dashed=False, lpos=None):
        (p, ps), (q, qs) = self.anchor(a), self.anchor(b)
        if via is None:
            if ps in "lr" and qs in "lr":
                mx = (p[0] + q[0]) / 2
                via = [(mx, p[1]), (mx, q[1])] if p[1] != q[1] else []
            elif ps in "tb" and qs in "tb":
                my = (p[1] + q[1]) / 2
                via = [(p[0], my), (q[0], my)] if p[0] != q[0] else []
            elif ps in "lr":
                via = [(q[0], p[1])]
            else:
                via = [(p[0], q[1])]
        pts = [p] + list(via) + [q]
        self.edges.append(dict(pts=pts, label=label, dashed=dashed, lpos=lpos))

    def svg(self):
        o = []
        uid = "hld-" + self.key
        o.append(f'<svg viewBox="0 0 {self.w} {self.h}" role="img" aria-labelledby="{uid}-t {uid}-d" xmlns="http://www.w3.org/2000/svg">')
        o.append(f'<title id="{uid}-t">{html.escape(self.title)}</title><desc id="{uid}-d">{html.escape(self.desc)}</desc>')
        o.append(f'<defs><marker id="{uid}-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="ah" d="M0,0 L10,5 L0,10 z"/></marker></defs>')
        for x, y, w, h, t in self.groups:
            o.append(f'<rect class="grp" x="{x}" y="{y}" width="{w}" height="{h}" rx="10"/>')
            o.append(f'<text class="gt" x="{x+10}" y="{y+16}">{html.escape(t)}</text>')
        for e in self.edges:
            d = "M" + " L".join(f"{x:.0f},{y:.0f}" for x, y in e["pts"])
            cls = "edge dash" if e["dashed"] else "edge"
            o.append(f'<path class="{cls}" d="{d}" marker-end="url(#{uid}-a)"/>')
        for id, n in self.nodes.items():
            x, y, w, h, k = n["x"], n["y"], n["w"], n["h"], n["kind"]
            if k == "store":
                ry = 5
                o.append(f'<path class="node store" d="M{x},{y+ry} a{w/2},{ry} 0 0 0 {w},0 a{w/2},{ry} 0 0 0 {-w},0 v{h-2*ry} a{w/2},{ry} 0 0 0 {w},0 v{-(h-2*ry)}"/>')
            else:
                o.append(f'<rect class="node {k}" x="{x}" y="{y}" width="{w}" height="{h}" rx="6"/>')
            lines = n["lines"]
            top = y + h / 2 - (len(lines) - 1) * 8 + 4 + (3 if k == "store" else 0)
            for i, l in enumerate(lines):
                cls = ' class="sub"' if i > 0 else ""
                o.append(f'<text{cls} x="{x+w/2:.0f}" y="{top+i*16:.0f}" text-anchor="middle">{html.escape(l)}</text>')
        for e in self.edges:
            if not e["label"]:
                continue
            pts = e["pts"]
            if e["lpos"]:
                lx, ly = e["lpos"]
            else:
                segs = [(pts[i], pts[i+1]) for i in range(len(pts)-1)]
                (a, b) = max(segs, key=lambda s: abs(s[0][0]-s[1][0]) + abs(s[0][1]-s[1][1]))
                lx, ly = (a[0]+b[0])/2, (a[1]+b[1])/2
            for i, l in enumerate(e["label"].split("\n")):
                tw = len(l) * LW + 8
                yy = ly + i * 13 - (len(e["label"].split("\n")) - 1) * 6.5
                o.append(f'<rect class="lblbg" x="{lx-tw/2:.0f}" y="{yy-9:.0f}" width="{tw:.0f}" height="13" rx="3"/>')
                o.append(f'<text class="lbl" x="{lx:.0f}" y="{yy+1:.0f}" text-anchor="middle">{html.escape(l)}</text>')
        o.append("</svg>")
        return "\n".join(o)


def firewall():
    d = D("firewall", "High-level design: ebpf-container-firewall",
          "Postgres holds the deny list; the API writes it and rings Redis; the agent reconciles BPF maps. In the kernel, the ingress hook learns IPs from DNS answers, connect4/sendmsg4 refuse them with EPERM, egress drops open flows, and events flow through a ring buffer to ClickHouse.",
          760, 470)
    d.group(8, 8, 744, 128, "Control plane (userspace)")
    d.node("api", 18, 44, 130, 56, "fw-api\nblock · unblock")
    d.node("pg", 190, 44, 120, 56, "Postgres\ndeny list", "store")
    d.node("redis", 352, 44, 120, 56, "Redis\npub/sub", "store")
    d.node("agent", 514, 44, 120, 56, "fw-agent\nreconcile 30s")
    d.node("ch", 660, 44, 84, 56, "ClickHouse\nevents", "store")
    d.edge("api.r", "pg.l", "write")
    d.edge("api.b", "redis.b", "publish", via=[(83, 122), (412, 122)])
    d.edge("redis.r", "agent.l", "ring")
    d.edge("agent.t", "pg.t", "read deny list", via=[(574, 30), (250, 30)])
    d.edge("agent.r", "ch.l")

    d.group(8, 170, 744, 172, "Linux kernel: eBPF on each container's cgroup")
    d.node("dom", 18, 200, 160, 48, "blocked names\n(suffix hashes)", "store")
    d.node("ingress", 18, 274, 160, 56, "cgroup_skb/ingress\nread DNS answers", "hook")
    d.node("ips", 226, 237, 140, 56, "denied_ips\nlearned A records", "store")
    d.node("egress", 420, 200, 180, 56, "cgroup_skb/egress\ndrop open flows", "hook")
    d.node("connect", 420, 274, 180, 56, "connect4 · sendmsg4\nrefuse with EPERM", "hook")
    d.node("rb", 644, 237, 100, 56, "ring\nbuffer", "store")
    d.edge("dom.b", "ingress.t", "match")
    d.edge("ingress.r", "ips.l", "learn")
    d.edge("ips.r", "egress.l")
    d.edge("ips.r", "connect.l", "check")
    d.edge("connect.r", "rb.l")
    d.edge("agent.b2", "dom.t", "sync maps", via=[(538, 152), (98, 152)])
    d.edge("agent.b2", "ips.t", via=[(538, 152), (296, 152)])
    d.edge("rb.t", "agent.b8", "events", via=[(694, 160), (610, 160)], lpos=(660, 160))

    d.group(8, 368, 744, 94, "Container")
    d.node("app", 18, 396, 200, 52, "app in container\nwget · proxy · browser")
    d.node("net", 560, 396, 184, 52, "DNS & websites\n(allowed traffic)", "ext")
    d.edge("app.t4", "ingress.b5", "DNS answers")
    d.edge("app.t85", "connect.b", "connect() · send()", via=[(188, 352), (510, 352)])
    d.edge("app.r", "net.l")
    return d, "High-level design. Postgres is the source of truth; the agent keeps the kernel's maps in step with it. In the kernel, DNS answers teach the firewall which IPs to refuse."


def edge():
    d = D("edge", "High-level design: mini-edge",
          "Clients pass the XDP shield, then mini-edge (Pingora) applies rate limit, WAF and routing before proxying upstream. Redis holds counters, strikes and the config version; Postgres holds routes and rules written by the admin API; every request is logged to ClickHouse. Repeat offenders are escalated to a shield block rule.",
          760, 390)
    d.node("clients", 16, 64, 110, 60, "clients\nlab · tunnel", "ext")
    d.node("xdp", 160, 64, 124, 60, "XDP shield\ndriver hook", "hook")
    d.node("edge", 320, 50, 204, 88, "mini-edge · Pingora\nrate limit → WAF\n→ route → proxy")
    d.node("up", 568, 64, 176, 60, "upstream apps\nby host + path")
    d.edge("clients.r", "xdp.l", "HTTP")
    d.edge("xdp.r", "edge.l")
    d.edge("edge.r", "up.l", "proxy")
    d.edge("edge.t15", "xdp.t", "escalate repeat offenders", via=[(351, 24), (222, 24)])
    d.node("redis", 150, 194, 168, 60, "Redis\nrate · strikes", "store")
    d.node("pg", 346, 194, 172, 60, "Postgres\nroutes · WAF rules", "store")
    d.node("ch", 564, 194, 180, 60, "ClickHouse\nrequest log", "store")
    d.edge("edge.b1", "redis.t", "count · strike")
    d.edge("pg.t", "edge.b6", "reload on change")
    d.edge("edge.b9", "ch.t", "log each request")
    d.node("admin", 346, 306, 172, 56, "admin API\n(axum)")
    d.node("ops", 564, 306, 180, 56, "console\noperator", "ext")
    d.edge("admin.t", "pg.b", "write")
    d.edge("admin.l", "redis.b", "bump version")
    d.edge("ops.l", "admin.r")
    return d, "High-level design. Cheap filtering low in the stack (XDP), smart filtering in the proxy. Config lives in Postgres and reaches the edge within a second, without a restart."


def gatebot():
    d = D("gatebot", "High-level design: gatebot-lite",
          "The XDP shield and mini-edge log to ClickHouse. Every 10 seconds gatebot-lite reads the last 60 seconds, decides, records the mitigation in Postgres, and blocks the source on the shield and on a Cloudflare IP list that a WAF rule refers to.",
          760, 330)
    d.node("shield", 16, 52, 130, 56, "XDP shield\nsampled drops", "hook")
    d.node("edge", 16, 150, 130, 56, "mini-edge\nWAF · 429s")
    d.node("ch", 210, 98, 120, 60, "ClickHouse\nlast 60 s", "store")
    d.node("gb", 390, 86, 170, 84, "gatebot-lite (Go)\nevery 10 s:\ndetect → decide → act")
    d.node("pg", 390, 220, 170, 70, "Postgres\nmitigations · TTLs\nallowlist · audit", "store")
    d.node("console", 210, 228, 120, 54, "console\nrelease", "ext")
    d.edge("shield.r", "ch.l3", "drops")
    d.edge("edge.r", "ch.l7", "refusals")
    d.edge("ch.r", "gb.l", "query")
    d.edge("gb.b", "pg.t", "record · cooldown")
    d.edge("console.r", "pg.l")
    d.edge("gb.t", "shield.t", "block rule: drop in the kernel", via=[(475, 22), (81, 22)])
    d.group(596, 40, 156, 270, "Cloudflare")
    d.node("list", 606, 72, 138, 60, "IP list\ngatebot_blocklist", "store")
    d.node("waf", 606, 178, 138, 74, "WAF rule\nip.src in $list\n→ block", "hook")
    d.edge("gb.r", "list.l", "items")
    d.edge("list.b", "waf.t", "used by")
    return d, "High-level design. One decision, two enforcement points: the shield drops the source in the kernel, and Cloudflare drops it at its edge before it reaches the laptop."


def cloudflare():
    d = D("cloudflare", "High-level design: connecting the lab to Cloudflare",
          "On the laptop, Claude Code with the cf CLI (broad login) creates the zone, DNS records, IP list and WAF rule; gatebot-lite uses a narrow token to add and remove list items. The registrar points the domain's nameservers at Cloudflare, and a Tunnel later connects a subdomain to mini-edge.",
          760, 320)
    d.group(8, 8, 280, 300, "My laptop")
    d.node("agent", 22, 44, 250, 60, "Claude Code + cf CLI\nbroad login · dry-run")
    d.node("gb", 22, 136, 250, 60, "gatebot-lite\nnarrow token: lists")
    d.node("mini", 22, 230, 250, 56, "mini-edge\n(next: via Tunnel)", "ext")
    d.group(330, 8, 422, 300, "Cloudflare account")
    d.node("zone", 346, 44, 170, 60, "zone\n11 DNS records", "store")
    d.node("list", 346, 136, 170, 60, "IP list\ngatebot_blocklist", "store")
    d.node("waf", 556, 136, 184, 60, "WAF custom rule\nip.src in $list", "hook")
    d.node("tunnel", 346, 230, 170, 56, "Tunnel\nedge subdomain", "ext")
    d.node("reg", 556, 44, 184, 60, "registrar\nnameservers → CF", "ext")
    d.edge("agent.r3", "zone.l3", "zone · DNS")
    d.edge("agent.r7", "waf.t", "create list + rule", via=[(310, 86), (310, 118), (648, 118)], lpos=(440, 118))
    d.edge("gb.r", "list.l", "edit items")
    d.edge("list.r", "waf.l")
    d.edge("reg.l", "zone.r", "NS")
    d.edge("tunnel.l", "mini.r", "connector", dashed=True)
    return d, "High-level design. The broad login set things up, once, with every write previewed; the long-running service only ever gets a token for the one list it edits."


def netlab():
    d = D("netlab", "High-level design: from the kernel to ClickHouse",
          "Packets hit two XDP programs: a flow monitor and a DDoS shield. Their Go agents export flows and sampled drops through Kafka into ClickHouse, shown in Grafana. The shield's rules live in Postgres, with Redis as the change doorbell. A packet-path benchmark compares kernel, XDP and DPDK, and a Convex console drives everything through a local bridge.",
          760, 360)
    d.group(8, 8, 520, 344, "Linux: Docker Desktop VM or CI runner")
    d.node("nic", 20, 74, 110, 56, "packets\neth0 · lo", "ext")
    d.node("flow", 150, 40, 160, 56, "XDP flow monitor\n5-tuple counters", "hook")
    d.node("shield", 150, 118, 160, 56, "XDP shield\nallow·block·bucket", "hook")
    d.node("fa", 360, 40, 150, 56, "flow agent\n(Go)")
    d.node("sa", 360, 118, 150, 56, "shield agent\n(Go)")
    d.node("pg", 150, 214, 160, 54, "Postgres\nrules (truth)", "store")
    d.node("redis", 360, 214, 150, 54, "Redis\ndoorbell", "store")
    d.node("bench", 20, 290, 470, 48, "packet-path benchmark: kernel · XDP · DPDK reflectors", "box")
    d.edge("nic.r3", "flow.l")
    d.edge("nic.r7", "shield.l")
    d.edge("flow.r", "fa.l", "map")
    d.edge("shield.r", "sa.l", "events")
    d.edge("pg.t", "sa.b2", "sync maps", via=[(230, 196), (390, 196)], lpos=(300, 196))
    d.edge("redis.t", "sa.b7", "ring")
    d.node("kafka", 560, 40, 184, 56, "Kafka\nflows · drops", "store")
    d.node("ch", 560, 120, 184, 56, "ClickHouse\nKafka engine → MV", "store")
    d.node("graf", 560, 200, 184, 54, "Grafana\ndashboards", "ext")
    d.node("console", 560, 284, 184, 60, "Convex console\n+ local bridge")
    d.edge("fa.r", "kafka.l3")
    d.edge("sa.r", "kafka.l8")
    d.edge("kafka.b", "ch.t")
    d.edge("ch.b", "graf.t")
    d.edge("console.l", "bench.r", "commands")
    return d, "High-level design. Two XDP programs on the same packets: one observes, one decides. Postgres is the truth for rules, Redis the doorbell, Kafka → ClickHouse the record."


def bridge():
    d = D("bridge", "High-level design: scrubber metrics bridge",
          "The monitor on each scrubbing host writes each message to two existing queues: the mit-region queue, where a forwarder feeds the aggregation pipeline (a Kinesis stream with one shard per mitigation, aggregated into 1-minute blobs), and the shield queue, read by a separate shield consumer. A third copy goes to the bridge queue. The bridge publishes typed records to five Kafka topics and deletes each message only after every record is acknowledged; failed messages return after the visibility timeout and go to a dead-letter queue after five receives. ClickHouse ingests the topics into deduplicating tables, and Grafana joins them with netflow.",
          760, 380)
    d.node("mon", 16, 120, 124, 76, "monitor\nper host\nevery 15 s", "hook")
    d.node("sq", 220, 12, 132, 46, "shield queue", "store")
    d.node("sc", 400, 10, 150, 50, "shield consumer\nnot touched", "ext")
    d.node("mq", 220, 82, 132, 50, "mit-region\nqueue", "store")
    d.node("fw", 400, 79, 150, 56, "forwarder\nto owning region", "ext")
    d.node("agg", 590, 67, 160, 80, "aggregation pipeline\nKinesis: 1 shard\nper mitigation\n1-minute blobs", "ext")
    d.node("bq", 220, 200, 132, 56, "bridge queue\nretry after 30 s", "store")
    d.node("dlq", 220, 312, 132, 44, "DLQ", "store")
    d.node("br", 400, 192, 150, 72, "bridge (Go)\ndecode · classify\npublish, then ack")
    d.node("k", 590, 192, 160, 72, "Kafka\n5 protobuf topics", "store")
    d.node("ch", 590, 300, 160, 64, "ClickHouse\ndedup tables", "store")
    d.node("g", 400, 304, 150, 56, "Grafana\n+ netflow join", "ext")
    d.edge("mon.r2", "sq.l", "awaited", via=[(188, 135), (188, 35)], lpos=(188, 72))
    d.edge("mon.r4", "mq.l", via=[(188, 150), (188, 107)])
    d.edge("mon.r8", "bq.l", "async", dashed=True, via=[(188, 181), (188, 228)], lpos=(188, 205))
    d.edge("sq.r", "sc.l")
    d.edge("mq.r", "fw.l")
    d.edge("fw.r", "agg.l")
    d.edge("bq.r", "br.l", "poll")
    d.edge("bq.b", "dlq.t", "5 failed receives")
    d.edge("br.r", "k.l")
    d.edge("k.b", "ch.t", "Kafka engine")
    d.edge("ch.l", "g.r")
    return d, "High-level design. The existing path is untouched: the monitor's third write is fire and forget, and the bridge owns its queue, so it can delete a message only after Kafka has every record from it."


def flowgate():
    d = D("flowgate", "High-level design: Flow Gating",
          "Packets from one source with random source ports reach the scrubber. The NIC's RSS spreads them over CPUs by the full 5-tuple; each CPU is a worker running the same XDP program: a first-match ACL, then for FLOW_GATE rules a SipHash over only the selected fields (here source and destination IP) into the worker's own bucket array, an EMA per flow. Under the limit the packet passes; over it, DROP mode drops it. The operator PUTs a JSON config to the agent, which writes rules into an unused slot and flips it. In phase 2 workers report heavy flows over a ring buffer and the agent's coordinator writes back a drop probability per flow. Prometheus and Grafana read the agent's metrics.",
          760, 430)
    d.node("src", 16, 150, 130, 72, "attack\n1 source IP\n40,000 ports", "ext")
    d.node("rss", 178, 150, 120, 72, "NIC RSS\nToeplitz over\nthe 5-tuple", "hook")
    d.group(330, 14, 250, 286, "each CPU = one worker (XDP)")
    d.node("acl", 350, 44, 210, 50, "ACL, first match\nFLOW_GATE, ALLOW", "hook")
    d.node("hash", 350, 124, 210, 50, "flow hash\nSipHash(SIP, DIP)", "hook")
    d.node("bk", 350, 204, 210, 72, "own bucket array\nEMA per flow\nno atomics", "store")
    d.node("pass", 614, 196, 130, 40, "pass", "ext")
    d.node("drop", 614, 248, 130, 40, "XDP_DROP", "ext")
    d.node("op", 16, 348, 130, 60, "operator\nJSON config", "ext")
    d.node("agent", 350, 344, 210, 68, "flowgate-agent\nrule slots · generations\ncoordinator (phase 2)")
    d.node("prom", 614, 352, 130, 52, "Prometheus\nGrafana", "ext")
    d.edge("src.r", "rss.l")
    d.edge("rss.r", "acl.l", "per CPU", via=[(314, 186), (314, 69)], lpos=(314, 128))
    d.edge("acl.b", "hash.t")
    d.edge("hash.b", "bk.t")
    d.edge("bk.r3", "pass.l", "under", via=[(587, 226), (587, 216)], lpos=(587, 204))
    d.edge("bk.r7", "drop.l", "over", via=[(587, 254), (587, 268)], lpos=(587, 282))
    d.edge("op.r", "agent.l", "PUT /config")
    d.edge("bk.b3", "agent.t3", "reports")
    d.edge("agent.t7", "bk.b7", "rules, drop p")
    d.edge("agent.r", "prom.l", "/metrics")
    return d, "High-level design. RSS still spreads the attack over every CPU; the second hash, over only the fields the rule picks, puts it back into one flow on each of them. Each CPU keeps its own buckets, so no packet touches another CPU's state."


POSTS = {"container-firewall": firewall, "mini-edge": edge, "gatebot-lite": gatebot,
         "connecting-to-cloudflare": cloudflare, "kernel-to-clickhouse": netlab,
         "scrubber-metrics-bridge": bridge, "flow-gating": flowgate}

LEGEND = ('<span class="hld-key"><i class="k-box"></i>service</span>'
          '<span class="hld-key"><i class="k-store"></i>data store</span>'
          '<span class="hld-key"><i class="k-hook"></i>kernel / enforcement</span>'
          '<span class="hld-key"><i class="k-ext"></i>outside the system</span>')

if __name__ == "__main__":
    root = sys.argv[1]
    warns = []
    for slug, fn in POSTS.items():
        d, cap = fn()
        warns += d.warn
        fig = (f'<figure class="hld">\n{d.svg()}\n<figcaption>{html.escape(cap)}'
               f'<span class="hld-legend">{LEGEND}</span></figcaption>\n</figure>')
        p = f"{root}/posts/{slug}.html"
        s = open(p).read()
        s = re.sub(r'\n\s*<figure class="hld">.*?</figure>', '', s, flags=re.S)  # idempotent
        body = s.index('<div class="body">')
        end_p = s.index('</p>', body) + 4
        s = s[:end_p] + "\n        " + fig + s[end_p:]
        open(p, "w").write(s)
        print("wrote", slug)
    if len(sys.argv) > 2 and sys.argv[2] == "--preview":
        pass
    for w in warns:
        print("WARN", w)

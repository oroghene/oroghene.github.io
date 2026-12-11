#!/usr/bin/env python3
"""Build feed.xml (RSS 2.0, full post content) from blog.html and posts/.

Usage: python3 tools/feed.py   (from the repo root)

The post list, dates, summaries and levels come from blog.html, so the feed
always matches the blog page. Each item carries the full post body, with
relative links made absolute and inline SVG diagrams swapped for their PNG
exports (posts/img/hld-<slug>.png, made by tools/export-diagrams.mjs), because
feed readers and Substack's importer don't render inline SVG.
"""
import datetime as dt
import email.utils
import html
import os
import re
import sys

SITE = "https://oroghene.me"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def absolutize(fragment, base):
    def fix(m):
        attr, q, url = m.group(1), m.group(2), m.group(3)
        if re.match(r"^(https?:|mailto:|#|data:)", url):
            return m.group(0)
        if url.startswith("/"):
            return f"{attr}={q}{SITE}{url}{q}"
        parts = (base.rsplit("/", 1)[0] + "/" + url).split("/")
        out = []
        for p in parts:
            if p == "..":
                out and out.pop()
            elif p != ".":
                out.append(p)
        return f"{attr}={q}{'/'.join(out)}{q}"
    return re.sub(r'\b(href|src)=(["\'])(.*?)\2', fix, fragment)


def post_body(slug):
    s = open(os.path.join(ROOT, "posts", slug + ".html"), encoding="utf-8").read()
    m = re.search(r'<div class="body">(.*)</div>\s*</article>', s, re.S)
    if not m:
        sys.exit(f"posts/{slug}.html: no <div class=\"body\"> found")
    body = m.group(1)

    def figure(fm):
        fig = fm.group(0)
        title = re.search(r"<title[^>]*>(.*?)</title>", fig, re.S)
        desc = re.search(r"<desc[^>]*>(.*?)</desc>", fig, re.S)
        cap = re.search(r"<figcaption>(.*?)<span class=\"hld-legend\">", fig, re.S)
        png = f"posts/img/hld-{slug}.png"
        if not os.path.exists(os.path.join(ROOT, png)):
            print(f"warning: {png} missing (run node tools/export-diagrams.mjs); feed shows the caption only", file=sys.stderr)
            return f'<p><em>{cap.group(1).strip() if cap else ""}</em></p>'
        alt = (title.group(1) + ". " if title else "") + (desc.group(1) if desc else "")
        return (f'<figure><img src="{SITE}/{png}" alt="{alt}">'
                f'<figcaption>{cap.group(1).strip() if cap else ""}</figcaption></figure>')

    body = re.sub(r'<figure class="hld">.*?</figure>', figure, body, flags=re.S)
    return absolutize(body.strip(), f"{SITE}/posts/{slug}.html")


def main():
    blog = open(os.path.join(ROOT, "blog.html"), encoding="utf-8").read()
    blog = re.sub(r"<!--.*?-->", "", blog, flags=re.S)
    title = html.unescape(re.search(r"<title>(.*?)</title>", blog, re.S).group(1).strip())
    lede = re.search(r'<p class="lede">(.*?)</p>', blog, re.S)
    items = []
    # Same-day posts keep the blog page's order: each one listed lower is a minute older.
    for pos, li in enumerate(re.findall(r"<li><a href=\"posts/([^\"]+)\.html\">(.*?)</a></li>", blog, re.S)):
        slug, inner = li
        h2 = html.unescape(re.sub(r"<[^>]+>", "", re.search(r"<h2>(.*?)</h2>", inner, re.S).group(1))).strip()
        date = re.search(r'<time datetime="([^"]+)"', inner).group(1)
        summary = re.search(r"<p>(.*?)</p>", inner, re.S)
        level = re.search(r'class="level"[^>]*>([^<]+)<', inner)
        mins = re.search(r"(\d+) min read", inner)
        when = dt.datetime.fromisoformat(date).replace(hour=12, tzinfo=dt.timezone.utc) - dt.timedelta(minutes=pos)
        url = f"{SITE}/posts/{slug}.html"
        note = f'<p><em>{mins.group(1)} min read · {level.group(1)}. Originally published at <a href="{url}">oroghene.me</a>.</em></p>' if mins and level else ""
        items.append((when, f"""  <item>
    <title>{html.escape(h2)}</title>
    <link>{url}</link>
    <guid isPermaLink="true">{url}</guid>
    <pubDate>{email.utils.format_datetime(when)}</pubDate>
    <description>{html.escape(html.unescape(re.sub(r"<[^>]+>", "", summary.group(1))).strip()) if summary else ""}</description>
{f"    <category>{html.escape(level.group(1))}</category>" + chr(10) if level else ""}    <content:encoded><![CDATA[{note}{post_body(slug).replace("]]>", "]]]]><![CDATA[>")}]]></content:encoded>
  </item>"""))
    if not items:
        sys.exit("no posts found in blog.html")
    latest = max(w for w, _ in items)
    feed = f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>{html.escape(title)}</title>
  <link>{SITE}/blog.html</link>
  <atom:link href="{SITE}/feed.xml" rel="self" type="application/rss+xml"/>
  <description>{html.escape(html.unescape(lede.group(1))) if lede else ""}</description>
  <language>en</language>
  <lastBuildDate>{email.utils.format_datetime(latest)}</lastBuildDate>
{chr(10).join(x for _, x in items)}
</channel>
</rss>
"""
    path = os.path.join(ROOT, "feed.xml")
    old = open(path, encoding="utf-8").read() if os.path.exists(path) else None
    if old != feed:
        open(path, "w", encoding="utf-8").write(feed)
    print(f"feed.xml: {len(items)} posts{'' if old != feed else ' (unchanged)'}")


if __name__ == "__main__":
    main()

"""Generate alternative reading formats from the published chapters in navigation order."""

from html import escape
from pathlib import Path
import subprocess
import tomllib
from urllib.parse import urljoin
import xml.etree.ElementTree as ET

from bs4 import BeautifulSoup


def publish_reading_formats(doc_dir: Path) -> None:
    site = doc_dir / "site"
    project = tomllib.loads((doc_dir / "zensical.toml").read_text())["project"]
    base = project["site_url"]
    title = project["site_name"]
    description = project["site_description"]
    index = [f"# {title}", "", f"> {description}", "", "## Reading formats", "",
             f"- [Plain text]({base}plain.txt)", f"- [Print edition]({base}print.html)",
             "", "## Chapters", ""]
    sections = []
    urls = []
    for chapter in project["nav"]:
        (label, source), = chapter.items()
        route = "" if source == "index.md" else Path(source).with_suffix("").as_posix() + "/"
        url = urljoin(base, route)
        page = site / route / "index.html"
        soup = BeautifulSoup(page.read_text(), "html.parser")
        article = soup.select_one("article.md-content__inner")
        if article is None:
            raise ValueError(f"No chapter content in {page}")
        index.append(f"- [{label}]({url})")
        urls.append(url)
        for prop, value in {"og:type": "article", "og:title": label,
                            "og:url": url, "og:description": description}.items():
            tag = soup.head.find("meta", property=prop)
            if tag is None:
                tag = soup.new_tag("meta", property=prop)
                soup.head.append(tag)
            tag["content"] = value
        page.write_text(str(soup))
        for element in article.select(".headerlink, script"):
            element.decompose()
        for element in article.select("[href], [src]"):
            for attr in ("href", "src"):
                if element.has_attr(attr):
                    element[attr] = urljoin(url, element[attr])
        for element in article.select("[id]"):
            del element["id"]
        sections.append(str(article))
    book = ('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>'
            + escape(title) + ' documentation</title><style>article+article{break-before:page}'
            'pre{white-space:pre-wrap}img,svg{max-width:100%}</style></head><body>'
            + "\n".join(sections) + '</body></html>')
    (site / "print.html").write_text(book)
    subprocess.run(["pandoc", "--from=html", "--to=plain", "--wrap=none",
                    "-o", str(site / "plain.txt")], input=book, text=True, check=True)
    index.extend(["", "## Papers", ""])
    for paper in sorted(site.glob("*.pdf")):
        reading_copy = paper.with_suffix(".html")
        paper_page = BeautifulSoup(reading_copy.read_text(), "html.parser")
        url = urljoin(base, reading_copy.name)
        urls.append(url)
        index.append(f"- [{paper_page.title.get_text(strip=True)}]({url})")
    (site / "llms.txt").write_text("\n".join(index) + "\n")
    (site / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {base}sitemap.xml\n")
    namespace = "http://www.sitemaps.org/schemas/sitemap/0.9"
    ET.register_namespace("", namespace)
    sitemap = ET.parse(site / "sitemap.xml")
    root = sitemap.getroot()
    existing = {loc.text for loc in root.iter(f"{{{namespace}}}loc")}
    for url in [*urls, urljoin(base, "print.html")]:
        if url not in existing:
            entry = ET.SubElement(root, f"{{{namespace}}}url")
            ET.SubElement(entry, f"{{{namespace}}}loc").text = url
    sitemap.write(site / "sitemap.xml", encoding="utf-8", xml_declaration=True)

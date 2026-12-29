"""Offline regression for mixed search labels. Run with Python Playwright and Chromium."""
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
GAMES = ["pokemon", "onepiece", "yugioh"]
CARDS = [
    dict(id=game, game=game, nameEn="Fixture", nameZh="Fixture", region="JP",
         printings=[dict(region=r, cardId=f"{game}-{r}") for r in regions])
    for game, regions in zip(GAMES, [["JP", "TW"], ["JP"], ["JP", "TW", "US"]])
]


def offline(route):
    url = urlsplit(route.request.url)
    if url.netloc != "fixture.invalid":
        return route.abort()
    if url.path == "/api/search":
        return route.fulfill(json={"data": CARDS, "meta": {"total": len(CARDS)}})
    if url.path == "/api/catalog":
        return route.fulfill(json={"data": {
            "games": [{"id": game, "nameZh": game} for game in GAMES],
            "series": [], "products": [],
        }})
    if url.path.startswith("/api/"):
        return route.fulfill(json={"data": []})
    path = (ROOT / (url.path.lstrip("/") or "index.html")).resolve()
    if path.is_relative_to(ROOT) and path.suffix in {".html", ".js", ".css", ".json", ".mjs"} and path.is_file():
        return route.fulfill(path=path)
    return route.abort()


# Check the text itself. A clipped child can have identical client and scroll widths.
MEASURE = """cards => cards.map(card => {
  const line = card.querySelector('.card-game');
  const labels = [...line.querySelectorAll('.badge')];
  return labels.map(label => {
    const range = document.createRange();
    range.selectNodeContents(label);
    const text = range.getBoundingClientRect();
    if (!text.width || !text.height || !label.checkVisibility()) return false;
    for (let node = label; node !== card.parentElement; node = node.parentElement) {
      const box = node.getBoundingClientRect();
      if (text.left < box.left - 1 || text.top < box.top - 1 ||
          text.right > box.right + 1 || text.bottom > box.bottom + 1) return false;
    }
    return true;
  });
})"""


def run(browser):
    page = browser.new_page(service_workers="block")
    page.route("**/*", offline)
    for lang in ["en", "ja", "ko", "zh-TW", "zh-CN"]:
        page.goto(f"https://fixture.invalid/?q=fixture&lang={lang}")
        page.evaluate("lang => localStorage.setItem('cardseek-lang',lang)", lang)
        page.reload()
        cards = page.locator("#cards .card")
        cards.first.locator(".card-game").wait_for(timeout=5000)
        assert page.evaluate("I18N.lang") == lang
        for width in [320, 390, 765, 768, 771, 1024, 1440]:
            page.set_viewport_size({"width": width, "height": 900})
            page.evaluate("document.fonts.ready")
            result = cards.evaluate_all(MEASURE)
            assert sorted(map(len, result)) == [2, 3, 4], (lang, width, result)
            assert all(map(all, result)), (lang, width, result)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            run(browser)
        finally:
            browser.close()

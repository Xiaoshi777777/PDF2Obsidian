export function extractFirstHeading(markdown: string): string | undefined {
  const lines = markdown.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('# ')) {
      continue;
    }

    const heading = trimmed.slice(2).trim();
    if (heading) {
      return heading;
    }
  }

  return undefined;
}

/**
 * 提取最长的 H1 作为论文标题。
 * MinerU 解析的 Markdown 首个 H1 可能是期刊页/网络首发标识（如《期刊名》网络首发论文），
 * 真正的论文标题通常更长且靠后，取最长 H1 能更准确命中论文题目。
 */
export function extractBestTitle(markdown: string): string | undefined {
  const headings = collectH1Headings(markdown);
  if (headings.length === 0) {
    return undefined;
  }

  return headings.reduce((best, heading) => (heading.length > best.length ? heading : best));
}

/**
 * 按文章语言提取标题：中文文章优先中文标题，英文文章优先英文标题。
 * 中文学术论文常同时带中英文标题，避免最长 H1 策略误选英文标题。
 */
export function extractTitleByLanguage(markdown: string, language: string): string | undefined {
  const headings = collectH1Headings(markdown);
  if (headings.length === 0) {
    return undefined;
  }

  const prefersChinese = language === 'zh-CN';
  const matched = headings.filter((heading) => (
    prefersChinese ? isMostlyChinese(heading) : !isMostlyChinese(heading)
  ));
  const pool = matched.length > 0 ? matched : headings;

  return pool.reduce((best, heading) => (heading.length > best.length ? heading : best));
}

function collectH1Headings(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('# '))
    .map((line) => line.slice(2).trim())
    .filter((heading) => heading.length > 0);
}

function isMostlyChinese(text: string): boolean {
  const hanCount = Array.from(text.matchAll(/\p{Script=Han}/gu)).length;
  return hanCount >= 2;
}

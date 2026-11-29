// 把正文中的引用标记统一成 Obsidian 原生上标语法：
// - <sup>[1]</sup> 等 HTML 上标 → ^[1]^
// - MinerU 未识别为上标的裸引用（认识[7]、[20-21]、[4,22]）→ ^[7]^、^[20-21]^、^[4,22]^
// - 数学公式外残留的 LaTeX 上标写法 ^{[1]} → ^[1]^
// 保护区域不处理：frontmatter、代码围栏、数学公式（$...$、$$...$$、\(...\)）、
// 双链 [[...]]、Markdown 链接/图片、其他 HTML 标签、行首的参考文献条目。

const TOKEN_START = '\uE000';
const TOKEN_END = '\uE001';

// 受保护片段：整段掩码；仅 <sup>…</sup> 捕获组一命中时转成 ^…^。
const SPAN_PATTERN =
  /<sup>([^<]*)<\/sup>|`[^`\n]+`|\\\([^\n]*?\\\)|\$\$[^$\n]*\$\$|\$[^$\n]*\$|\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]*\)|\[[^\]]*\]\([^)]*\)|<\/?[a-zA-Z][^>]*>/gi;

// 裸引用：前一个可见字符必须是汉字/中文标点/英文标点/收尾括号/引号/掩码结尾，
// 行首的参考文献条目（[1] IPCC…）没有前导字符，天然不匹配。
const CITATION_PATTERN =
  /([\uE001\u3400-\u9fff，。；：！？、（）【】《》「」『』—…“”‘’.,;:!?)}"'’”]\s*)\[(\d+[a-z]?(?:\s*[,，、;；\-–—~～]\s*\d+[a-z]?)*)\](?!\^)/g;
// \u3400-\u9fff 覆盖汉字及扩展 A 区，保证「认识[7]」这类中文正文引用能被识别；
// \uE001 是掩码 token 的结尾标记，保证紧跟在被保护片段之后的引用也能识别。
// 结尾 (?!\^) 防止把已是上标的 ^[7]^ 二次转换，保证重复运行幂等。

// 数学公式外残留的 ^{[1]} / ^[1] 写法（原公式在 $ 外被截断时出现）。
const LATE_CARET_PATTERN =
  /\^{\s*\[(\d+(?:\s*[,，、;；\-–—~～]\s*\d+)*)\]\s*\}?(?!\^)/g;

export function normalizeSuperscriptCitations(markdown: string): string {
  const tokens: string[] = [];
  const lines = markdown.split(/\r?\n/);
  let inFrontmatter = (lines[0] ?? '').trim() === '---';
  let inFence = false;
  let inMathBlock = false;

  const maskLine = (line: string): string => {
    const token = `${TOKEN_START}${tokens.length.toString(36)}${TOKEN_END}`;
    tokens.push(line);
    return token;
  };

  const processed = lines.map((rawLine, index) => {
    let line = rawLine;

    if (inFrontmatter) {
      if (index > 0 && line.trim() === '---') {
        inFrontmatter = false;
      }
      return maskLine(line);
    }

    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      return maskLine(line);
    }
    if (inFence) {
      return maskLine(line);
    }

    if (inMathBlock) {
      if (line.includes('$$')) {
        inMathBlock = false;
      }
      return maskLine(line);
    }
    if (/^\s*\$\$/.test(line)) {
      const rest = line.replace(/^\s*\$\$/, '');
      if (!rest.includes('$$')) {
        inMathBlock = true;
      }
      return maskLine(line);
    }

    // 行内顺序：先掩码受保护片段（仅 <sup>…</sup> 直接转上标），再处理 LaTeX 残留与裸引用；
    // 被掩码的内容从头到尾不会被改写。
    line = line.replace(SPAN_PATTERN, (match, supContent: string | undefined) => {
      if (supContent !== undefined) {
        return `^${supContent}^`;
      }
      const token = `${TOKEN_START}${tokens.length.toString(36)}${TOKEN_END}`;
      tokens.push(match);
      return token;
    });

    line = line.replace(LATE_CARET_PATTERN, '^[$1]^');
    line = line.replace(CITATION_PATTERN, '$1^[$2]^');

    return line;
  });

  // 全部行处理完再统一还原被掩码的受保护片段。
  const result = processed.join('\n');
  return result.replace(
    new RegExp(`${TOKEN_START}([0-9a-z]+)${TOKEN_END}`, 'g'),
    (_, index: string) => tokens[Number.parseInt(index, 36)] ?? ''
  );
}

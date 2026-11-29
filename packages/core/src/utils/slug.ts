export function toSlug(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 150);
}

/**
 * 生成保留可读性的标题式文件夹名：保留中文、字母、数字、空格和常见标点，
 * 仅移除 Windows 文件系统与 Obsidian 链接中的非法字符。用于以文章题目命名论文目录。
 */
export function toTitleSlug(value: string): string {
  const cleaned = value
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|[\]^#]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 100);

  return cleaned || toSlug(value);
}

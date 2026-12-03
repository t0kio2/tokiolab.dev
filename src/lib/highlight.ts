import { codeToHtml } from 'shiki';

const LANGUAGE_ALIASES: Record<string, string> = {
	bash: 'shellscript',
	sh: 'shellscript',
	shell: 'shellscript',
	dockerfile: 'docker',
	text: 'text',
	plaintext: 'text',
};

function decodeHtml(value: string) {
	return value
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, code: string) =>
			String.fromCodePoint(Number(code)),
		)
		.replace(/&#x([\da-f]+);/gi, (_, code: string) =>
			String.fromCodePoint(Number.parseInt(code, 16)),
		);
}

function getLanguage(attributes: string) {
	const language = attributes.match(
		/\bclass=["'][^"']*\b(?:language|lang)-([\w-]+)/i,
	)?.[1];
	if (!language) return 'text';
	return LANGUAGE_ALIASES[language.toLowerCase()] || language.toLowerCase();
}

/** microCMSのHTMLに含まれるコードブロックをビルド時にシンタックスハイライトする。 */
export async function highlightCodeBlocks(content: string) {
	const blocks = [
		...content.matchAll(/<pre>\s*<code([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi),
	];
	if (blocks.length === 0) return content;

	let highlighted = content;
	for (const block of blocks) {
		const [fullMatch, attributes, encodedCode] = block;
		const code = decodeHtml(encodedCode);
		let html: string;

		try {
			html = await codeToHtml(code, {
				lang: getLanguage(attributes),
				theme: 'github-dark',
			});
		} catch {
			// CMSに未知の言語が追加されても、コード自体はそのまま表示する。
			html = `<pre><code>${encodedCode}</code></pre>`;
		}

		highlighted = highlighted.replace(fullMatch, html);
	}

	return highlighted;
}

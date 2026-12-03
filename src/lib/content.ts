import { highlightCodeBlocks } from './highlight';

function wrapTables(content: string) {
	return content.replace(
		/<table(?:\s[^>]*)?>[\s\S]*?<\/table>/gi,
		(table) => `<div class="table-scroll">${table}</div>`,
	);
}

export async function renderBlogContent(content: string) {
	const highlightedContent = await highlightCodeBlocks(content);
	return wrapTables(highlightedContent);
}

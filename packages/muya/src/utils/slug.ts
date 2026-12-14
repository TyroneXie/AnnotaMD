import GithubSlugger, { slug } from 'github-slugger';

export function generateGithubSlug(text: string): string {
    return slug(text.trim());
}

export function createHeadingSlugger() {
    const slugger = new GithubSlugger();
    return (text: string) => slugger.slug(generateGithubSlug(text) || 'heading', true);
}

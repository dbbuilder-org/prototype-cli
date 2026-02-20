/**
 * Build the prompt string sent to Claude Code's -p flag.
 */
export function buildPrompt({ name, description, framework }) {
  const frameworkBlock =
    framework === 'nextjs'
      ? `- Use **Next.js 16** with the App Router (app/ directory)
- Use \`npx create-next-app@latest . --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --yes\` to scaffold`
      : `- Use **Vite + React** with TypeScript
- Use \`npm create vite@latest . -- --template react-ts\` to scaffold, then install Tailwind CSS v4`;

  return `You are building a polished client-facing prototype web application.

## Project: ${name}

## Description
${description}

## Tech Stack & Requirements
${frameworkBlock}
- **shadcn/ui** for components (install via \`npx shadcn@latest init -d\` then add components as needed)
- **Tailwind CSS v4** for styling
- **Recharts** for any charts or data visualizations
- **Lucide React** for icons
- **TypeScript** throughout
- Use realistic **mock data** — no database, no backend API calls
- Fully **responsive** design (mobile, tablet, desktop)
- Professional, modern UI with consistent color scheme and typography
- Include navigation, proper page layout, and polished spacing

## Build Requirements
- The project MUST compile successfully: run \`npm run build\` at the end and fix any errors
- Fix ALL TypeScript errors and warnings before finishing
- Do NOT leave any placeholder "TODO" sections — implement everything fully
- Ensure all imports resolve correctly

## Important
- Work in the CURRENT directory (it is already created for you)
- Install all dependencies before writing code
- At the very end, run \`npm run build\` and confirm it passes with zero errors`;
}

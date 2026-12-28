// Markwright — opens .md files as a document you edit like a Word or Notion page.
// The file on disk stays plain Markdown, and a save rewrites only the blocks you changed.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { registerCommands } from "./opener/commands";
import { MarkdownOpener } from "./opener/MarkdownOpener";
import { PlanCard } from "./opener/PlanCard";
import "./editor/editor.css";

export default definePluginApp((app) => {
  app.slots.fileOpener({
    id: "rich-markdown",
    title: "Markwright",
    extensions: ["md", "markdown", "mdc", "mdx"],
    component: MarkdownOpener,
  });
  app.slots.messageDirective({ id: "markwright", component: PlanCard });
  registerCommands(app);
});

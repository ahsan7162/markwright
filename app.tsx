// Markwright — opens .md files as a document you edit like a Word or Notion page.
// The file on disk stays plain Markdown, and a save rewrites only the blocks you changed. Text, JSON, sheets, Word
// documents, presentations and databases open in editors of their own (files/), each loaded when it is first needed.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { FileOpener } from "./files/FileOpener";
import { KINDS } from "./files/kinds";
import { registerCommands } from "./opener/commands";
import { MarkdownOpener } from "./opener/MarkdownOpener";
import { PlanCard } from "./opener/PlanCard";
import "./editor/editor.css";
import "./files/files.css";
import "./files/json/json.css";
import "./files/sheet/sheet.css";
import "./files/document/document.css";
import "./files/slides/slides.css";
import "./files/database/database.css";

export default definePluginApp((app) => {
  app.slots.fileOpener({
    id: "rich-markdown",
    title: "Markwright",
    extensions: ["md", "markdown", "mdc", "mdx"],
    component: MarkdownOpener,
  });
  app.slots.fileOpener({ id: "files", title: "Markwright", extensions: KINDS.flatMap(({ extensions }) => [...extensions]), component: FileOpener });
  app.slots.messageDirective({ id: "markwright", component: PlanCard });
  registerCommands(app);
});

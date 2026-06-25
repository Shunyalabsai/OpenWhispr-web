import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const VALID_FORMATS = new Set(["paragraph", "list", "string"]);

const BUILTIN_TEMPLATES = {
  daily_standup: JSON.parse(
    readFileSync(join(__dirname, "defaultTemplates", "daily_standup.json"), "utf-8")
  ),
  standard_meeting: JSON.parse(
    readFileSync(join(__dirname, "defaultTemplates", "standard_meeting.json"), "utf-8")
  ),
};

export function validate(template) {
  if (!template.name || template.name.trim().length === 0) {
    return "Template name cannot be empty";
  }
  if (!template.description || template.description.trim().length === 0) {
    return "Template description cannot be empty";
  }
  if (!template.sections || template.sections.length === 0) {
    return "Template must have at least one section";
  }
  for (let i = 0; i < template.sections.length; i++) {
    const section = template.sections[i];
    if (!section.title || section.title.trim().length === 0) {
      return `Section ${i} has empty title`;
    }
    if (!section.instruction || section.instruction.trim().length === 0) {
      return `Section '${section.title}' has empty instruction`;
    }
    if (!VALID_FORMATS.has(section.format)) {
      return `Section '${section.title}' has invalid format '${section.format}'. Must be 'paragraph', 'list', or 'string'`;
    }
  }
  return null;
}

export function toMarkdownStructure(template) {
  let markdown = "# <Add Title here>\n\n";
  for (const section of template.sections) {
    markdown += `**${section.title}**\n\n`;
  }
  return markdown;
}

export function toSectionInstructions(template) {
  let instructions =
    "- **For the main title (`# [AI-Generated Title]`):** Analyze the entire transcript and create a concise, descriptive title for the meeting.\n";
  for (const section of template.sections) {
    instructions += `- **For the '${section.title}' section:** ${section.instruction}.\n`;
    const itemFormat = section.item_format || section.example_item_format;
    if (itemFormat) {
      instructions += `  - Items in this section should follow the format: \`${itemFormat}\`.\n`;
    }
  }
  return instructions;
}

export function getBuiltinTemplate(id) {
  return BUILTIN_TEMPLATES[id] || null;
}

export function getBuiltinTemplates() {
  return { ...BUILTIN_TEMPLATES };
}

export function listBuiltinTemplateIds() {
  return Object.keys(BUILTIN_TEMPLATES);
}

export { BUILTIN_TEMPLATES };

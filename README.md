# Table Width Plus

Resize Markdown table columns and rows in Obsidian by dragging their borders.

![Demo](assets/demo.gif)

- **Independent columns**: dragging one column border changes only that column; the others keep their width.
- **Row heights**: drag a row's bottom border to make it taller.
- **Stable identity**: widths are stored per note path and per table position in the note, so they survive adding rows or columns and renaming or moving the note.
- **Untouched by default**: tables you never dragged keep Obsidian's native layout.
- Works in Live Preview and Reading view. Desktop only.

## Usage

1. Hover a column border in a table until the cursor changes to ↔, then drag.
2. Hover a row's bottom border until the cursor changes to ↕, then drag.
3. Double-click a column border to reset that table's widths.

Commands (Command palette):

- **Set default widths from the current table**: new tables start with the widths of the last table you dragged.
- **Show default widths**.

## Data

Widths are saved in the plugin's own `data.json` inside your vault's `.obsidian/plugins/table-width-plus/`. Nothing leaves your device: the plugin makes no network requests.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "Table Width Plus".

Manual: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/table-width-plus/`, then enable the plugin.

## Credits

Based on [Table Width](https://github.com/capgemini-c/obsidian-table-width) by Karolis Kalanta (MIT). Table Width Plus adds independent column resizing, row heights and storage keyed by note path and table position.

## License

[MIT](LICENSE)

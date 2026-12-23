# Office

Opens Word, Excel and PowerPoint files in Pi Roam's File pane, and gives agents tools that read them and PDFs. Everything is read on your own Pi: no file leaves it for a conversion service, and none is ever changed.

## View documents

Open a file from **Files** or from a link in a conversation.

- **Word** (`.docx`, `.docm`, `.dotx`, `.dotm`): one continuous page with headings, lists, tables, pictures, footnotes and reviewers' comments. Tracked changes show as if accepted.
- **Excel** (`.xlsx`, `.xlsm`, `.xltx`, `.xltm`): each sheet as a grid, with numbers and dates in their own formats. Point at a cell to see its formula. Long sheets start with 200 rows and 50 columns; **Show more rows** and **Show more columns** add to them.
- **PowerPoint** (`.pptx`, `.pptm`, `.ppsx`, `.ppsm`, `.potx`, `.potm`): the slides below each other, with **Speaker notes** under those that have them. Charts show as tables of their data.

Pi Roam already shows PDFs itself, so this plugin leaves their viewing alone.

The viewers are for reading, not a print preview. Word's page layout, headers and footers are left out, slides don't animate, and a shape that isn't a rectangle, an oval or a line is drawn as a rectangle.

## Let agents read them

Ask an agent about a file, such as "What changed between budget-2025.xlsx and budget-2026.xlsx?". It has three tools, which work on the machine and folder of its session:

- **Outline documents**: title, author and dates, with a document's headings, a workbook's sheets, a deck's slides, or a PDF's pages, bookmarks and form fields.
- **Read documents**: the text as Markdown with its tables, links, notes and comments. An agent can ask for some pages, slides or one sheet.
- **Read spreadsheet cells**: values to compute with, and the formulas behind them.

Turn single tools off in **Settings**, under **Agent tools → Office**, for the whole Pi or for one project or session.

## How it works

The viewers read a file in your browser. The agent tools read it in the session's worker, on whichever machine the session uses. Both share one reader, so an agent sees what you see.

```mermaid
---
config:
  flowchart:
    curve: step
---
flowchart LR
  File["DOCX, XLSX, PPTX"] --> Pane["File pane viewers"]
  File --> Tools["Agent tools"]
  PDF["PDF"] --> Tools
  subgraph Browser["Your browser"]
    Pane
  end
  subgraph Worker["Session worker"]
    Tools
  end
  Tools --> Text["Markdown, cells, outline"]
```

## Limits

- Files up to 64 MB. Larger ones can still be downloaded.
- Password-protected files and the old binary formats (`.doc`, `.xls`, `.ppt`) can't be opened. Save them again as `.docx`, `.xlsx` or `.pptx`.
- Scanned PDF pages hold no text. The tool names those pages; it does no OCR.
- Formulas are not recalculated: values are those last saved in the file.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.office
```

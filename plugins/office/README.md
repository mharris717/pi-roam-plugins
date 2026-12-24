# Office

Opens Word, Excel, OpenDocument, PowerPoint and CSV files in Pi Roam's File pane, and gives agents tools that read them and PDFs and write new Excel and Word files. All of it happens on your own Pi: no file leaves it for a conversion service.

![A CSV file in the File pane, filtered by region and units and sorted by units](https://rcarmo.github.io/pi-roam-plugins/assets/screenshots/office-csv.png)

## View documents

Open a file from **Files** or from a link in a conversation. Viewing never changes a file, and a file that an agent writes again while it is open shows anew within about two seconds.

- **Word** (`.docx`, `.docm`, `.dotx`, `.dotm`): one continuous page with headings, lists, tables, pictures, footnotes and reviewers' comments. Tracked changes show as if accepted.
- **Excel and OpenDocument** (`.xlsx`, `.xlsm`, `.xltx`, `.xltm`, `.ods`, `.ots`): each sheet as a grid, with numbers and dates in their own formats. Point at a cell to see its formula. Long sheets start with 200 rows and 50 columns; **Show more rows** and **Show more columns** add to them.
- **CSV** (`.csv`, `.tsv`, `.tab`): a table to search, sort and filter. Press a column's name to sort by it. A column's filter finds text, or compares: `>300`, `<=2026-06-30`, `=North`, `!=paid`. The separator and the text encoding are found by themselves. With the Editor plugin on too, a CSV or TSV file opens in **Edit** first: choose **Table** in the menu at the pane's foot.
- **PowerPoint** (`.pptx`, `.pptm`, `.ppsx`, `.ppsm`, `.potx`, `.potm`): the slides below each other, with **Speaker notes** under those that have them. Bar, line, area, scatter, pie and doughnut charts are drawn; other kinds show as tables of their data.

Pi Roam already shows PDFs itself, so this plugin leaves their viewing alone.

The viewers are for reading, not a print preview. Word's page layout, headers and footers are left out, slides don't animate, and a shape that isn't a rectangle, an oval or a line is drawn as a rectangle.

## Let agents work with them

Ask an agent about a file, such as "What changed between budget-2025.xlsx and budget-2026.xlsx?", or for one, such as "Turn orders.csv into a summary workbook and a one-page Word report". Its tools work on the machine and folder of its session:

| Switch | Tool | What it does |
| --- | --- | --- |
| **Outline documents** | `rcarmo__office__doc__inspect` | Title, author and dates, with a document's headings, a workbook's sheets, a deck's slides, or a PDF's pages, bookmarks and form fields. |
| **Read documents** | `rcarmo__office__doc__read` | The text as Markdown with its tables, links, notes and comments. An agent can ask for some pages, slides or one sheet. |
| **Read spreadsheet cells** | `rcarmo__office__doc__cells` | Values to compute with, and the formulas behind them, from XLSX, ODS and CSV. |
| **Write Excel files** | `rcarmo__office__doc__write_xlsx` | A new workbook with sheets, formulas, dates, number formats and column widths. |
| **Write Word files** | `rcarmo__office__doc__write_docx` | A new document from Markdown: headings, lists, tables, quotes, code, links and pictures. |

The two writing tools make whole new files. They replace an existing one only when the agent asks for that outright.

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
  File["DOCX, XLSX, ODS, PPTX, CSV"] --> Pane["File pane viewers"]
  File --> Tools["Agent tools"]
  PDF["PDF"] --> Tools
  subgraph Browser["Your browser"]
    Pane
  end
  subgraph Worker["Session worker"]
    Tools
  end
  Tools --> Text["Markdown, cells, outline"]
  Tools --> New["New XLSX and DOCX"]
```

A document is never trusted. Its text and pictures go into Pi Roam's own elements, so nothing in it runs, no picture is fetched from the web, and only web and mail links can be pressed. Oversized or misleading ZIP and XML contents are refused before they fill the memory.

## Limits

- Files up to 64 MB. Larger ones can still be downloaded.
- An agent that asks for a workbook with more than about 100 MB of sheets gets the first ones, and the names of the others to read one by one.
- Password-protected files and the old binary formats (`.doc`, `.xls`, `.ppt`) can't be opened. Save them again as `.docx`, `.xlsx` or `.pptx`.
- Scanned PDF pages hold no text. The tool names those pages; it does no OCR.
- Formulas are not calculated: a value shown is the one saved in the file. In a workbook an agent wrote, a formula without a value shows as the formula until Excel or LibreOffice opens and saves the file.
- Agents can't change part of an existing Office file, or write PowerPoint and OpenDocument files.

## Installation

```sh
pi-roam plugin install git:github.com/rcarmo/pi-roam-plugins --yes
pi-roam plugin on rcarmo.office
```

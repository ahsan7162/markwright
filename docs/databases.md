# SQLite databases

Opens `.sqlite`, `.sqlite3`, `.db` and `.db3` files, to look at and query. It never changes them. What all editors share, such as **Find a tool** and asking an agent about what is selected, is in [All guides](README.md#what-the-editors-share).

![A query and its result](../screenshots/10-databases.png)

- **Data:** sort, filter, find in any column, follow a link to another table, and see a long value, picture or JSON in full.
  Choose cells to see their sum and average, and press a number to copy it. The picture before a column's name says what it holds
- **Structure:** columns, indexes, links between tables, triggers, and a diagram. Point at a table there to see only what it is linked to
- **SQL:** a few queries for your own tables to begin with, colours, names completed as you type, the query plan, and a **Stop** button. ⌘Enter runs the statement you are in,
  ⌘⇧Enter all. Sort and filter the result, and export it to CSV or JSON

A database is only ever read: a query can't change it or reach another file. A table with millions of rows opens at once.
Markwright can read databases on the machine that runs bb only.

# Footnotes

Text with a footnote.[^1] Another one[^long-note], and the first again[^1].

- In a list[^1]
- **Bold with a note[^long-note]**

| Name | Note |
| ---- | ---- |
| a    | [^1] |

[^1]: The note, with a [link](https://a.dev) and `code`.
[^long-note]: The first paragraph,
which goes on here.

    A second paragraph, and some code:

    ```js
    const a = "[^1]";
    ```

    - an item
[^unused]: Nothing points here.

The text goes on[^missing] below the notes.

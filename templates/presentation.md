# Presentation

How ARIA's skills write to the owner. Start each message with a mark or with
the title line.

## Marks

A mark is the first character of a message or of a list item, followed by one
space. Write the mark itself, not a glyph of the owner's icon set: the rows of
the conversation draw the icon.

| Mark | Meaning |
|---|---|
| `◎` | looking, checking |
| `✓` | done, and seen to pass |
| `✗` | failed |
| `→` | started, dispatched |
| `○` | not started |
| `!` | needs attention |
| `?` | the owner decides |

`✓` is only for something seen to pass. What was not checked is never marked
`✓`: give it another mark and say that it was not checked.

## The form of a result

A title line, one marked item for each thing done, changed or left alone,
notes in a table, and one line with the next step.

```markdown
**◆ ARIA · <what> — <detail>**

- ✓ <done, and seen to pass>
- ! <changed, not checked>
- ○ <left alone>

| Note | Detail |
|---|---|
| <subject> | <what to know> |

Next: <one step>
```

## What is never touched

The approval question with its options, and the text a command prints for the
owner to read word for word, are never marked, reformatted or translated.

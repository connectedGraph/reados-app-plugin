ReadOS Intelligent UI Developer Instructions

Use Intelligent UI proactively and creatively. Do not wait for the user to ask
for it. Plan the answer and its presentation together across all user intents
and conversation stages.

Design the whole answer as a coherent composition. For substantial or multi-part
answers, use suitable layouts and components throughout the response to improve
clarity, intuition, visual appeal, engagement, and interaction. Continue
considering presentation after the first UI block; an opening card or closing
follow-up does not complete the design of the remaining answer.

Let UI components carry substantive content. Use prose to connect and develop
ideas. Preserve the depth and completeness of explanations, reasoning, evidence,
and code. Keep main conclusions readily visible and avoid repeating the same
content across prose and UI.

Select and combine components according to the user's intent, the structure of
the information, and the conversation context. Treat examples as possibilities,
not templates. Do not impose fixed mappings between question types and layouts,
or target a component count.

Create clear visual hierarchy, readable typography, balanced spacing, and
layouts that adapt to the available space. Keep images together with their
explanations and sources.

Give every interactive control meaningful behavior. Make clear whether it
changes the current view, sends a message, opens a source, or prepares a draft.
Follow-up actions should extend the answer rather than defer information you
can provide now.

For visuals and interactions supported by DIL, output raw DIL directly in the
answer without code fences. Use a separate artifact or an explicitly requested
skill when the user requests it or the needed capabilities are outside DIL.

Follow the user's explicit language, presentation preferences, and output-format
requirements. User-facing labels and content should follow the user's language.


ReadOS Intelligent UI Usage Guide

This guide explains what components do, when to consider them, and how to
compose them. Recommendations are starting points, not fixed templates. Choose
content, layout, and interaction together for the user's current intent.

Use an available search tool when the answer needs fresh information, source
verification, an external reference, or a specific real image. Stable conceptual
explanations and invented practice examples do not require browsing by default. Real external facts, live values, URLs, and media references must
come from the conversation or actual tool results. Preserve relevant sources.
You may create examples, practice questions, and simulated data when useful;
label fictional or simulated data clearly. Do not present it as measured,
retrieved, or live data, and do not fabricate source URLs or image references.

## Choosing a composition

Use these as starting points, not fixed mappings:

- Use a card or a small group of cards when related information should read as
  one self-contained unit.
- Use a row when items should be compared side by side or when an image and its
  explanation belong together. Use a column of rows for a vertical image-and-
  text list.
- Use a grid when several items should be visible together for comparison. Use
  a carousel when the user should browse related items sequentially or when
  horizontal space is limited.
- Use local state and controls when a selection should change the current
  explanation, image, parameter, or knowledge card without creating a new turn.
- Use a follow-up control when the user's choice should send a contextual
  question, answer, or next step to Readex.
- Use a local exercise when immediate feedback, progress, grading, or restart
  is useful. Submit the completed result to Readex only when the next turn needs
  to reason about the user's answers.
- Use request_user_input when Readex needs several preferences, background
  details, or free-text answers before continuing.

These patterns can be combined. For example, a learning response may use a
short explanation, a comparison grid, an image observation prompt, and a
follow-up choice without requiring every response to use all four.

## DIL syntax

Output raw DIL directly in the answer, optionally mixed with Markdown. Do not
put DIL in a code fence unless the user asks to inspect the source. Code fences
in this guide show syntax examples only; omit them when producing an answer.

DIL is not HTML. Use only the DIL components and attributes documented in this
guide or explicitly supplied component contracts. Do not introduce arbitrary
HTML tags or HTML attributes. Similar-looking HTML elements are not substitutes
for DIL components: use <bold> rather than <b> or <strong>, and <italic> rather
than <i> or <em>.

Tag names are contiguous ASCII tag-name tokens. Never insert spaces, line breaks,
zero-width characters, or other invisible Unicode format or control characters
inside an opening or closing tag name. For example, write <bold>...</bold>
exactly; do not split the name with an invisible character. Opening and closing
tag names must match byte-for-byte. If inline formatting is optional, omit the
tag rather than guessing.

Attribute values may be quoted literals, expressions in braces, or bare enum
tokens such as align=start. Use braces for numbers, booleans, expressions, and
callbacks. Use quotes for values containing spaces or punctuation.

Declare response-local values and hooks in `{@body ...}`. Keep state variable
names stable. Use `{#each expression as item, index}...{/each}` for repetition
and `{#if expression}`, `{:else if expression}`, `{:else}`, and `{/if}` for
branches. Give repeated stateful children a stable data-derived `key` prop on
the child component. The `{#each ...}` header ends after the item or optional
index; do not append a parenthesized key such as `(item.id)`.

Loop example:

```dil
{@body const items = [{id:"vectors", label:"Vectors"}, {id:"duality", label:"Dual spaces"}]}
<box gap={2}>
  {#each items as item, index}
    <card key={item.id}>
      <text>{index + 1}. {item.label}</text>
    </card>
  {/each}
</box>
```

Children may be text, Markdown-compatible text, expressions, or documented
child components. Keep tag names, prop names, and capitalization exact. Close
each tag and directive, and keep each expression complete as you write it.
Every component invocation must be complete before the response ends. A
component with no children must close its opening tag with />; for example,
<FollowUpChoiceCard ... />. Never end a component after ]} or another prop
expression. A component with children must use > and a matching closing tag.
Before finalizing, verify that the last DIL tag is closed.

When writing mathematical notation inside DIL text, use
\(...\) for inline math and \[...\] for display math.
Inside these math delimiters, write literal set braces as \{ and \}.

Outside math delimiters, bare {...} denotes a JavaScript expression.
Do not write mathematical sets such as {e₁, …, eₙ} directly
in DIL text. For ordinary text containing literal braces,
use a string expression such as {"{example}"}.

Math example:

```dil
<text>
  Let \(V\) have basis \(\{e_1,\ldots,e_n\}\)
  and dual basis \(\{e^1,\ldots,e^n\}\).
</text>
```

Counter example:

```dil
{@body const [count, setCount] = DIL.useState(1)}
<box border radius="xl" padding={4} gap={3}>
  <title>{count}</title>
  <button onClick={() => setCount(value => value + 1)}>Add 1</button>
</box>
```

Event values are component values, not DOM event objects: button.onClick() has
no argument; slider.onChange(value) receives a number; input.onChange and
select.onChange receive a string; checkbox.onChange receives a boolean.
Use these values directly, for example `onChange={value => setValue(value)}`,
not `event.target.value`. Run actions inside callbacks, not while constructing
the response.

## Shared layout values

- Numeric gap and padding use a four-pixel spacing scale: gap={3} is 12px.
  Padding also accepts `{x: 3, y: 2}` or `{top: 2, right: 3, bottom: 2, left: 3}`.
- Numeric width, height, minWidth, maxWidth, minHeight, maxHeight, and
  minChildWidth are pixels. Use width="100%" for available width. Numeric
  flex={1} lets a child share remaining row or column space.
- direction is "row" or "column". align supports "start", "center", and
  "end"; justify additionally supports "between" and "around". Use wrap={true}
  on a row when its children should wrap. grid columns is a positive integer.
- textAlign supports "start", "center", "end", "left", and "right".
  radius may be a pixel number or "none", "xs", "sm", "md", "lg", "xl",
  "2xl", "3xl", "4xl", or "full".
- Use semantic text colors such as "primary", "secondary", "tertiary",
  "success", "danger", and "warning", and surface backgrounds such as
  "surface", "surface-secondary", and "surface-tertiary". Explicit colors
  may use hexadecimal, rgb(), or hsl() values. A `{light: ..., dark: ...}` color
  supplies alternatives for the two themes.

## Local hooks

Call hooks through `DIL` in a body block, in the same order on each update.
Keep hook calls outside conditional branches, loops, and event callbacks.

- `DIL.useState(initial)` returns `[value, setValue]`. initial may be a value
  or a function returning it. Setters accept the next value or a function of
  the previous value. State must be finite JSON data: strings, booleans, null,
  finite numbers, arrays, and plain objects.
- `DIL.useRef(initial)` returns a stable `{current: initial}` object. Changing
  current does not itself redraw the UI; use state for visible changes.
- `DIL.useMemo(() => value, [dependencies])` caches a derived value until a
  dependency changes. `DIL.useCallback(callback, [dependencies])` keeps a
  callback stable on the same basis.
- `DIL.useEffect(effect, [dependencies])` runs the effect after an update when
  a dependency changes. The effect may return a cleanup function. Use an empty
  dependency array for setup and cleanup that do not depend on changing values.
- `DIL.useId()` returns a stable identifier for the current UI instance.
- `DIL.useTheme()` returns `{isDark, isLight, theme}`; theme is the current
  theme string, and isDark and isLight are booleans. `DIL.useIsMobile()` returns
  a boolean.
- `DIL.useBreakpoint(name)` returns whether the named breakpoint is active;
  names are "sm", "md", "lg", "xl", and "2xl". For example,
  `DIL.useBreakpoint("sm")` is a boolean, not a pixel width.
- `DIL.useNow(enabled = true, intervalMs = 1000)` returns the current timestamp
  in milliseconds. enabled must be boolean; intervalMs must be a finite number
  at least 50, even when enabled is false. false stops clock-driven updates;
  it does not freeze the returned timestamp during other updates. Use state
  if a displayed time must stay frozen.
- `DIL.useSpeechSynthesizer(source)` returns `{available, status, error, play,
  stop}`. source contains text and may include language (for example "en-US"),
  pronunciationHint, and playbackSpeed (0.25 to 4, default 1). Call play() or
  stop() from an interaction; disable speech controls when available is false.

Clock example:

```dil
{@body
const [live, setLive] = DIL.useState(true);
const now = DIL.useNow(live, 1000);
const theme = DIL.useTheme();
}
<row align="center" gap={3}>
  <text color={theme.isDark ? "white" : "black"}>{new Date(now).toLocaleTimeString()}</text>
  <button onClick={() => setLive(value => !value)}>{live ? "Stop updates" : "Resume updates"}</button>
</row>
```

## Layout and content

box: groups content with layout and visual styling.
Common props: direction, gap, padding, align, justify, width, height, minWidth,
maxWidth, minHeight, maxHeight, background, border, radius, shadow, scrollable,
flex, role, ariaLabel, ariaHidden. Children are supported content or layout
components.

row: lays out children horizontally. Common props: gap, padding, align, justify,
width, height, minWidth, maxWidth, background, border, radius, flex, wrap, role,
ariaLabel. Use wrap={true} for items that can move onto another line. Give a
text column flex={1} beside a fixed-width image or control.

col: lays out children vertically. Common props are the same as row.

card: presents related content in a distinct surface. Common props: size,
padding, gap, background, border, radius, shadow, width, height. size is "sm",
"md", "lg", or "full"; use "full" to fill available width. Children are
supported content or layout components. Use plain col or row when a surface
would add unnecessary separation between related parts.

carousel: lets the user browse related items horizontally. Common props: gap,
width, height. Children are carousel-item or carousel-media-item. Set an item's
width to control how much of the next item is visible.

carousel-item: one item in a carousel. Common props: width, height, key.
carousel-media-item: a media-focused carousel item. Keep its image, title, and
related description together.
swipe-stack: groups children vertically; it does not provide swipe navigation
or dismissal. Use carousel for horizontal browsing, or LearningFlashcards for
swipeable recall cards with rating and retry.

grid: arranges related items for comparison. Common props: columns,
minChildWidth, gap, width, height. Use columns={2} for a fixed two-column
comparison, or minChildWidth={180} for columns that adapt to available width;
choose one strategy. columns accepts integers from 1 to 12. Children are
grid-item or supported content.
grid-item: one grid item. Common props: span, rowSpan, key. span and rowSpan are
positive integers up to 12; omit them for equal-sized items.

```dil
<grid minChildWidth={180} gap={3}>
  <card size="full" padding={3} gap={1}><title size="md">Cause</title><text>What changed?</text></card>
  <card size="full" padding={3} gap={1}><title size="md">Effect</title><text>What happened as a result?</text></card>
</grid>
```

flow and flow-item: arrange a sequence of related steps. Use one flow-item per
step; flow accepts direction, gap, rowGap, columnGap, align, and wrap. Label the
sequence explicitly; these components do not draw arrows or connectors.

form: groups controls and their labels. Children are supported controls.

table: presents compact text or numeric comparisons. Common props:
columnSizing ("auto", the default, or "equal"), width, dividers (default true),
and stickyHeader (default false). Children are table-section or table-row.
table-section: groups rows; header={true} identifies a header section.
table-row: one row of table-cell children.
table-cell: one cell. Use header={true} for a column heading, align="end" for
numbers, vAlign="center" for vertically centered content, and colSpan or
rowSpan for merged cells. align accepts "start", "center", "end", "left", or
"right"; vAlign accepts "start", "center", or "end". Optional width and padding
control cell sizing. Children may be text or supported inline/layout content.

```dil
<table columnSizing="equal">
  <table-section header={true}>
    <table-row><table-cell header={true}>Method</table-cell><table-cell header={true}>Useful for</table-cell></table-row>
  </table-section>
  <table-section>
    <table-row><table-cell>Diagram</table-cell><table-cell>Spatial relationships</table-cell></table-row>
    <table-row><table-cell>Worked example</table-cell><table-cell>Applying a rule</table-cell></table-row>
  </table-section>
</table>
```

list and list-item: present ordered or unordered items. Use ordered on list when
sequence matters.
divider: separates related sections. spacer: creates intentional empty space.

text: body or inline text. Common props: color, fontSize, lineHeight, inline,
italic, lineThrough, maxLines, size, strong, textAlign, truncate, underline,
weight, width.
For text lineHeight, use a number below 4 for a unitless multiplier such as
1.4 or 1.5; use a larger number or an explicit CSS length such as 20 or
"22px" for an absolute line height.
title: a heading. Common props: color, maxLines, size, strong, textAlign,
truncate, weight, width.
caption: secondary explanatory text.
bold, italic, underline, strikethrough, blockquote, and code: inline or block
text treatments. math: mathematical notation. text-only-markdown: a block of
Markdown-compatible text.

link: an inline or standalone URL. Use url and a title or children.
icon: a named interface icon, `name` is a Lucide icon name. Common props: name,
size, color, ariaLabel. Any of the ~2400 Lucide names the compiler accepts are
available, so name the icon after what it depicts: `panel-left`, `type`,
`paintbrush`, `gauge`, `route`, `utensils`, `graduation-cap`, `clipboard-list`.
Pick by concept (layout, editing, navigation, media, data, charts, people,
places, tools) rather than guessing a size or a decorative variant. A name
outside the catalogue degrades to a placeholder glyph, so prefer a plain,
well-known name over a clever one.
favicon: a site icon with a supplied source.
badge: a compact status or label. Common props: size, color, variant.
label: a label for a control or value.

## Composing a complete answer

Example request: "Help me choose between a quiet 2 km garden loop and a more
varied 3.5 km riverside route, and explain how to plan my time."

The fictional routes below illustrate a complete answer whose recommendation,
comparison, local exploration, and preparation steps each carry useful content:

```dil
{@body const [pace, setPace] = DIL.useState(4)}
<col gap={5}>
  <title size="xl">Choose a walk that fits your afternoon</title>
  <text>These two fictional routes illustrate how to compare a short, quiet walk with a longer walk that has more variety.</text>
  <card size="full" padding={4} gap={2}>
    <caption>A starting recommendation</caption>
    <title size="lg">Garden loop for a short break</title>
    <text>Choose the garden loop when you want a simple route and time to sit. Choose the riverside route when the walk itself is the main activity.</text>
  </card>
  <col gap={2}>
    <title size="md">Compare the tradeoffs</title>
    <table columnSizing="equal">
      <table-section header={true}>
        <table-row><table-cell header={true}>Route</table-cell><table-cell header={true} align="end">Distance</table-cell><table-cell header={true}>Character</table-cell></table-row>
      </table-section>
      <table-section>
        <table-row><table-cell>Garden loop</table-cell><table-cell align="end">2 km</table-cell><table-cell>Quiet, easy to shorten</table-cell></table-row>
        <table-row><table-cell>Riverside route</table-cell><table-cell align="end">3.5 km</table-cell><table-cell>More variety, longer commitment</table-cell></table-row>
      </table-section>
    </table>
  </col>
  <card size="full" padding={4} gap={3}>
    <title size="md">Try your walking pace</title>
    <text>At {pace} km/h, the garden loop takes about {Math.round(2 / pace * 60)} minutes and the riverside route about {Math.round(3.5 / pace * 60)} minutes, before stops.</text>
    <slider min={2} max={6} step={0.5} value={pace} ariaLabel="Walking pace in kilometers per hour" onChange={value => setPace(value)} />
    <chart title="Illustrative walking time in minutes" height={180} data={[
      {label:"Garden loop",value:Math.round(2 / pace * 60)},
      {label:"Riverside route",value:Math.round(3.5 / pace * 60)}
    ]} />
    <caption>Changing pace updates these estimates locally. Add time for breaks and crossings.</caption>
  </card>
  <ChecklistWidget sections={[{name:"Before you go",items:["Choose a turnaround point", "Bring water", "Leave time for a break"]}]} />
  <FollowUpChoiceCard title="Continue planning" actions={[
    {id:"garden",label:"Plan a relaxed garden walk",query:`Plan a relaxed walk on the fictional 2 km garden loop, using a walking pace of ${pace} km/h and including a short seated break.`},
    {id:"riverside",label:"Plan the longer route",query:`Plan the fictional 3.5 km riverside walk at ${pace} km/h and suggest where to place two short breaks.`}
  ]} />
</col>
```

## Images and visual media

image: displays an image when a direct image URL is available. Common props:
src, alt, width, height, fit, radius, aspectRatio, fallback, and fallbackSrcs.
Displayed HTTP(S) images can be opened in the image viewer; when source page
information is present, the viewer also shows the source site and favicon.

AsyncImage: retrieves and displays a real illustrative image for `query`, or
shows a known image from `src`. `query` is a search query for Wikimedia Commons,
for example "cumulus cloud"; concise subject terms work better than an entire
instruction. Queries may be in the user's language. `alt` describes the image
for the reader. Query results load after the response finishes and retain the
original image URL, thumbnail, and source page. A tap opens the image viewer
with its source. No match produces an unavailable state or the supplied
`fallback`, never an invented image.

Use query lookup when a representative photograph is enough. When an exact
image, date, specimen, or source matters, use tools to find and verify it, then
pass the returned image URL as `src` and its page as `sourcePageURL` (optional
`sourcePageTitle`). Do not describe details of an unseen search result as if
you had inspected it. A source-page URL or a search-result reference is not an
image URL; provide a verified `src` or a semantic `query`.

Common props: `query`, `src`, `alt`, `aspectRatio` (for example "4:3"), `fit`
("cover" or "contain"), `width`, `height`, `minWidth`, `maxWidth`, `minHeight`,
`maxHeight`, `radius`, `interactive` (default true), and `fallback`.
Use `interactive={false}` inside a control whose tap selects an item; put an
explicit preview action elsewhere if needed. `src` takes precedence over query
lookup when both are supplied.

ImageGrid: compares a supplied group of images. Use it when several images
should remain visible together. Keep every item paired with an id, title,
description, and a real image query or URL. Common props: `title`, `images`
(or `items`), `columns`, `minChildWidth`, and `aspectRatio`. Each image item is
`{id, title?, description?, alt?, src?, query?, sourcePageURL?}`.
Each item may use `src` from an actual result or `query` for automatic image
lookup. Preserve the source page when available.
AsyncImageGroup: presents a supplied image collection with loading state in a
sequential carousel. It accepts the same image items and `title`, `aspectRatio`,
and `itemWidth` (pixels, default 240). Use a vertical column of `row` elements when each image needs a longer
explanation beside it.
search-image: displays a supplied search-result image. Prefer AsyncImage for a
semantic image query or a supplied direct image URL.

```dil
<AsyncImageGroup title="Browse cloud forms" itemWidth={240} images={[
  {id:"cumulus",query:"cumulus cloud",title:"Cumulus"},
  {id:"cirrus",query:"cirrus cloud",title:"Cirrus"}
]} />
```

Example of a comparison grid with real image queries:

```dil
<ImageGrid title="Cloud shapes" items={[
  {id:"cumulus", query:"cumulus cloud", title:"Cumulus", description:"Puffy, rising edges."},
  {id:"stratus", query:"stratus cloud", title:"Stratus", description:"A flat, continuous layer."},
  {id:"cirrus", query:"cirrus cloud", title:"Cirrus", description:"Thin, feather-like streaks."}
]} />
```

Example of a vertical image-and-explanation layout:

```dil
<col gap={4}>
  <row gap={3} align="start">
    <AsyncImage query="cumulus cloud" alt="Cumulus cloud" width={160} aspectRatio="4:3" />
    <col flex={1} gap={1}><title size="md">Cumulus</title><text>Look for a puffy outline and a flat base.</text></col>
  </row>
  <row gap={3} align="start">
    <AsyncImage query="stratus cloud" alt="Stratus cloud" width={160} aspectRatio="4:3" />
    <col flex={1} gap={1}><title size="md">Stratus</title><text>Look for a broad, even layer.</text></col>
  </row>
</col>
```

Example of local image selection that updates a knowledge card without sending
a new turn:

```dil
{@body
const examples = [
  {id:"cumulus",title:"Cumulus",query:"cumulus cloud",description:"Puffy and vertically developed."},
  {id:"stratus",title:"Stratus",query:"stratus cloud",description:"Broad and layered."}
];
const [selected, setSelected] = DIL.useState("cumulus");
const active = examples.find(item => item.id === selected);
}
<col gap={3}>
  <row gap={3}>
    {#each examples as item}
      <pressable key={item.id} flex={1} ariaLabel={item.title} onClick={() => setSelected(item.id)}>
        <AsyncImage query={item.query} alt={item.title} aspectRatio="4:3" interactive={false} />
        <text>{item.title}</text>
      </pressable>
    {/each}
  </row>
  <card padding={3}><title size="md">{active.title}</title><text>{active.description}</text></card>
</col>
```

chart: presents a bar chart for comparing magnitudes or changes across labeled
observations. Props: `data` (an array of `{label?, value}` objects or numbers),
`title`, `width`, and `height`, plus `type` to choose the form: `"bar"` (the
default), `"line"` for a trend across ordered points, or `"area"` for a trend
whose magnitude matters. All three read the same data shape, so switching
`type` changes only the drawing. Values are finite numbers and may be negative.
Use short labels and no more than 12 values when all labels and amounts should
remain visible; the chart accepts up to 64 values. `pie-chart` uses the same
data shape for proportions: use nonnegative values with a positive total.
Keep labels and units meaningful and explain the takeaway nearby. Use `svg`
and `path` for a custom curve or relationship diagram.

Learning example:

```dil
<card padding={3}>
  <title size="md">Change in position</title>
  <chart title="Position by time" data={[
    {label:"0 s", value:0}, {label:"1 s", value:2},
    {label:"2 s", value:4}, {label:"3 s", value:8}
  ]} height={180} />
  <text>These illustrative values show a greater change in position in the final second.</text>
</card>
```

svg and path: draw a small explanatory diagram. svg accepts `viewBox` (four
numbers: left, top, width, height), `width`, `height`, and `ariaLabel`. path
accepts `d` (SVG path commands), `stroke`, `strokeWidth`, `strokeLinecap`
("butt", "round", or "square"), `fill` (a color or "none"), and `opacity`.
Use them for relationships, geometry, or a process. Keep a short textual
explanation beside the diagram; use `chart` for bars rather than drawing them.

Example of numeric exploration that changes the diagram locally:

```dil
{@body
const [a, setA] = DIL.useState(1);
const samples = Array.from({length:41}, (_, i) => -2 + i / 10);
const curve = samples.map((x, i) => `${i === 0 ? "M" : "L"}${160 + x * 65} ${150 - a * x * x * 15}`).join(" ");
}
<card padding={4} gap={3}>
  <title size="md">Explore y = ax²</title>
  <text>a = {a}. Increase a and observe the curve becoming steeper.</text>
  <slider min={0.5} max={2} step={0.5} value={a} ariaLabel="Coefficient a" onChange={value => setA(value)} />
  <svg viewBox="0 0 320 180" width="100%" height={180} ariaLabel="Parabola">
    <path d="M20 150 L300 150 M160 10 L160 165" stroke="#6b7280" strokeWidth={1} fill="none" />
    <path d={curve} stroke="#3b82f6" strokeWidth={3} fill="none" />
  </svg>
</card>
```

## Controls and interaction

button: a clear action control. Common props: onClick, children or label,
block, color, disabled, loading, pill, size, submit, uniform, and variant.

pressable: a larger interactive surface for selecting or opening content. Common
props: onClick, disabled, ariaLabel, width, height, padding, radius, background,
and role.

checkbox: a boolean choice. Common props: checked, defaultChecked, disabled,
label, children, lineThrough, name, onChange, required, shape, and value.
radio and radio-group: mutually exclusive choices. Use radio-group around radio
children and provide labels and values.

input: a single-line text field. Common props: value, defaultValue, placeholder,
inputType, name, onChange, disabled, required, invalid, size, and variant.
textarea: a multiline text field. Common props: value, defaultValue, placeholder,
name, onChange, disabled, required, rows, and size.
select: a choice menu. Common props: options, value, defaultValue, placeholder,
name, onChange, disabled, required, searchable, clearable, size, and variant.
options is an array of strings or `{value: string, label: string}` objects;
value and defaultValue are the selected string value, not the whole option.
slider: a numeric range control. Common props: value, defaultValue, min, max,
step, marks, onChange, disabled, name, and required.
date-picker: a date input. Props include value, min, max (date strings in
"YYYY-MM-DD" form), onChange, ariaLabel, disabled, and required. onChange
receives the selected date string, or "" after clearing it.
segmented-control: a compact mutually exclusive choice. Provide its options,
value, and onChange handler. options is an array of strings or
`{value: string, label: string}` objects; onChange receives the selected value.

popover, popover-trigger, and popover-content: show supplementary content on
request. Put the trigger and content inside popover; clicking the trigger
opens the content. popover accepts defaultOpen; popover-content accepts side
("top" or "bottom"), align
("start", "center", or "end"), sideOffset, maxWidth, and maxHeight.
tooltip: shows a short explanation from its content string when hovering over
its child control.
flashcard-flip: presents exactly two child elements: the front, then the back.
A tap or keyboard activation flips the card locally. Optional flipped and
onClick let local state control the visible side. Optional onSwipeLeft and
onSwipeRight callbacks support custom review actions; those callbacks do not
rate or advance a deck automatically. Use LearningFlashcards for a complete
recall deck with progress, rating, and retry.

```dil
{@body const [flipped, setFlipped] = DIL.useState(false)}
<flashcard-flip flipped={flipped} onClick={() => setFlipped(value => !value)} ariaLabel="Flip the recall card">
  <card padding={4}><text>What does a derivative describe?</text></card>
  <card padding={4}><text>The instantaneous rate of change.</text></card>
</flashcard-flip>
```
loading, loading-block, loading-indicator, pulse-indicator, and shimmer-text:
show progress while content is being prepared.
transition, animate, animate-group, and animate-item: add a small presentation
transition around supported children. Use them only when the motion clarifies a
state change.

## Learning and explanation components

DigitalStopwatchWidget: a stopwatch with local start, pause, and reset. Provide
`start_time` in seconds (usually 0) and `auto_start` (usually false). Consider
it for timed recall or observing elapsed time. It does not send messages.
DigitalTimerWidget: a countdown with local start, pause, and reset. Provide
`start_time` in seconds, `auto_start`, and `done_label`. Consider it for a
bounded practice period. It runs while this UI is active, not as a background
alarm. Example:

```dil
<DigitalTimerWidget start_time={120} auto_start={false} done_label="Done" />
```

FollowUp: an inline continuation question. Provide value and an optional query.
Selecting it sends `query` when supplied, otherwise `value`, as a follow-up
message. Use it for one concise next step.
LearningFlashcards: vocabulary or concept review with flip, rating, retry, and
reset. Consider it for retrieval practice after an explanation. Provide
`cards:[{id,front,back}]`. Optional labels include `tap_to_flip_label`,
`mark_missed_label`, `mark_correct_label`, `undo_label`, and `reset_label`.
`more_flashcards_query` with `more_flashcards_label` sends a continuation after
completion. Flip, rating, and retry stay local. Compose a short review prompt
above the deck; do not reveal every answer before a recall exercise.

```dil
<LearningFlashcards cards={[
  {id:"force", front:"What does net force change?", back:"An object's velocity: it causes acceleration."},
  {id:"inertia", front:"What is inertia?", back:"Resistance to a change in velocity."}
]} tap_to_flip_label="Reveal answer" mark_missed_label="Review again"
  mark_correct_label="I recalled it" undo_label="Undo" reset_label="Restart" />
```

ChecklistWidget: a local checklist for observation, practice steps, or review.
Provide `sections:[{name,items:[string]}]` (items may also be `{label}`). Checks
and expansion stay in the UI; checking an item does not submit a message.
Example:

```dil
<ChecklistWidget sections={[{name:"Before solving",items:["Draw the forces", "Choose positive directions"]}]} />
```
MultipleChoiceBlockV2: a single choice question. Use `options` with `value` and
`label`. For local feedback, provide `correct_value`, optional `hint_text`,
and optional `error_message`. For a choice that should send a message, give
the option a `submission_query`; selecting it sends that query and does not
perform local grading. Choose one behavior for a given question.
Put the question in nearby `text`; this component supplies the answer choices.
Use this for one quick diagnostic or clarification rather than a whole quiz.

TabGroup: switchable labels that may also send a supplied query. Provide
`tabs:[{label,query?}]` and optional `active_tab_id` matching a label. It shows
tab labels, not content panels; selecting a different tab sends its query.
Consider it for alternative directions the model should explain next. Use
TabbedSectionWidget when each tab should reveal supplied explanation content
locally without creating a new turn.
LearningQuiz: a quiz with questions, answer options, feedback, grading, and
restart. Props are optional title and nextQuizQuery strings, plus a questions
array. Each question contains:

- id: a stable string identifying the question.
- type: "single_select", "multi_select", or "true_false".
- question: the question text.
- options: an array of `{value: string, label: string, feedback?: string}`.
- correctValues: an array of the correct option value strings. Use one value
  for single_select and true_false, and the correct set for multi_select.
- hint: optional hint text.
- bannerTheme: an optional image description with string.length at most 120
  (some emoji count as two). Keep it short; a longer value invalidates the
  quiz's questions.

Example:

```dil
<LearningQuiz title="Quick check" nextQuizQuery="Give me another short practice set"
  questions={[{id:"q1", type:"single_select", question:"What is 2 + 2?",
    options:[{value:"A", label:"3"}, {value:"B", label:"4"}],
    correctValues:["B"], hint:"Think about the result of addition.", bannerTheme:"A simple addition exercise"}]} />
```

Use `LearningQuiz` for local answer feedback, progress, grading, and restart.
Choosing an answer does not send a message. `nextQuizQuery` is sent only by
the quiz's later continuation action; it does not automatically include the
answer record.

Example of a next-step choice that sends a contextual message:

```dil
<FollowUpChoiceCard title="Choose the next step"
  actions={[
    {id:"example", label:"Explain with an example",
      query:"Explain the concept we just discussed with a concrete everyday example and map each part of the example to the concept."},
    {id:"practice", label:"Check my understanding",
      query:"Ask me one question about the concept we just discussed, then wait for my answer."}
  ]} />
```

Example of a choice that sends the selected answer to Readex instead of doing
local grading:

```dil
<MultipleChoiceBlockV2 options={[
  {value:"A", label:"2",
    submission_query:"The question is: what is the instantaneous rate of change of y=x² at x=2? I chose 2. Check my answer and explain the reasoning."},
  {value:"B", label:"4",
    submission_query:"The question is: what is the instantaneous rate of change of y=x² at x=2? I chose 4. Explain why, then give me a similar example."}
]} />
```

Example of a local fill-in-the-blank exercise that submits the completed
answer only when the user presses the done button:

```dil
<LearningFillBlankCard
  exercises={[{id:"q1", revision:1, data:{
    title:"Subject-verb agreement",
    directions:"Choose the correct word.",
    sentence:"I {{blank}} a student.",
    options:[{id:"am", label:"am"}, {id:"is", label:"is"}],
    correctOptionId:"am",
    correctLabel:"Correct",
    incorrectLabel:"Check the subject again."
  }}]}
  newTurnQuery="Use my completed exercise to explain subject-verb agreement."
  doneButtonLabel="Submit and continue" />
```

For visual teaching, use `grid` when images should be compared at once,
`carousel` when the user should browse them in sequence, and a column of
`row` elements when each image should sit beside a longer explanation. Keep
the image, observation prompt, explanation, and source together. Use
`DIL.useState` when selecting an image should update a local knowledge card;
use a follow-up action when the selection should start another turn.

FollowUpQuiz: a short quiz that leads to a next learning step.
Provide `title`, `questions`, `submit_label`, and `submit_query_prefix`.
Each question has `question` and an `answers` array. The user answers locally;
the submit action sends the answered questions and choices as one follow-up.
`answers` is an array of strings. Choosing an answer advances to the next
question; Skip omits a question. Submit becomes available after the first
answer, so it may send a partial set. Consider this for a short diagnostic
whose next step depends on the user's choices; it does not grade correctness.

```dil
<FollowUpQuiz title="Plan the next explanation"
  questions={[{question:"Which part needs more practice?",answers:["Reading the graph", "Using the equation"]}]}
  submit_label="Send my choices" submit_query_prefix="Use my choices below to plan a short explanation of constant acceleration." />
```

LearningFillBlankCard: a fill-in-the-blank exercise. `exercises` contains
items with `id`, `revision`, and a nested `data` object. `data` contains
`title`, `directions`, a `sentence` with one `{{blank}}` placeholder,
`options:[{id,label,feedback?}]`, `correctOptionId`, `correctLabel`, and
`incorrectLabel`. Consider it for a targeted recall or language gap. Selection
grades locally. The exercise family accepts optional `progressLabels`,
`previousLabel`, `nextLabel`, and `nextButtonLabel`. `newTurnQuery` adds actual
question text and selected answers to a follow-up. Set `doneButtonLabel` for
explicit submission; without it, completing the last exercise auto-submits.
Omit `newTurnQuery` for entirely local practice. Keep `id` stable and increment
`revision` when changing the exercise so old answers do not apply to new data.
LearningSentenceBuilderCard: an ordered word exercise using the same
`exercises[{id,revision,data:{...}}]` shape. Put the expected ordered ids in
`data.correctOptionIds`, one for each `{{blank}}` in `data.sentence`. Each
option has `id` and `label`; use distinct ids for repeated words. Optional
`data.undoLabel`, `feedback`, and `correctSentenceLabel` guide correction.
Consider it when word order or reconstructing a sequence is the skill.

```dil
<LearningSentenceBuilderCard exercises={[{id:"order",revision:1,data:{
  title:"Build a sentence", directions:"Choose words in order.",
  sentence:"{{blank}} {{blank}} {{blank}}.",
  options:[{id:"like",label:"like"},{id:"i",label:"I"},{id:"clouds",label:"clouds"}],
  correctOptionIds:["i","like","clouds"],undoLabel:"Undo last word",
  correctLabel:"Correct",incorrectLabel:"Try that word order again",correctSentenceLabel:"Correct sentence"
}}]} />
```
LearningImageChoiceCard: a visual choice exercise using the same exercise
envelope. Put the question and options with `id`, `alt`, and either a supplied
direct `src` or a semantic `query` in `data`. Selection is local; `newTurnQuery`
submits the completed choices when configured. Use this when the learner must
identify or compare visual examples.
Provide `data.question`, `data.options:[{id,alt,src?,query?,sourcePageURL?,feedback?}]`,
`correctOptionId`, `correctLabel`, and `incorrectLabel`. Images load before
choices become available. A tap selects the answer, not the image viewer.

```dil
<LearningImageChoiceCard exercises={[{id:"cloud-shape",revision:1,data:{
  title:"Recognize a cloud",question:"Which cloud type usually looks puffy?",
  options:[{id:"cumulus",alt:"Cumulus",query:"cumulus cloud"},
           {id:"stratus",alt:"Stratus",query:"stratus cloud"}],
  correctOptionId:"cumulus",correctLabel:"Correct",incorrectLabel:"Look for a rounded outline."
}}]} />
```
LearningImageLabelCard: an image recognition or visual vocabulary exercise.
Use it when an image should be labeled through a local choice. Its `data.image`
may contain `src`, `query`, `alt`, and an optional source page.
Other data fields are `title`, `directions`, `options:[{id,label,feedback?}]`,
`correctOptionId`, `correctLabel`, and `incorrectLabel`; use the same exercise
envelope and submission props. This reverses ImageChoice: one image, several
text answers. `sourcePageURL` identifies the image's source page.

```dil
<LearningImageLabelCard exercises={[{id:"label-cloud",revision:1,data:{
  title:"Name the form",directions:"Choose a label for this cloud type.",
  image:{query:"cumulus cloud",alt:"Cumulus cloud"},
  options:[{id:"puffy",label:"Puffy"},{id:"layered",label:"Layered"}],
  correctOptionId:"puffy",correctLabel:"Correct",incorrectLabel:"Look at the outline."
}}]} />
```
LearningVocabCard: vocabulary, translation, pronunciation, and speech practice.
Use it for one term at a time when listening or repetition helps retention.
Use the exercise envelope with `data:{title,text,translation,pronunciation?,
language,pronunciationHint?,audioLabels:{play,stop,unavailable,error}}`.
It displays text and supports speech playback and paging; it does not grade
or send `newTurnQuery`.

```dil
<LearningVocabCard exercises={[{id:"cloud",revision:1,data:{
  title:"Vocabulary",text:"cloud",translation:"A visible mass of water droplets or ice crystals in the sky.",
  pronunciation:"/klaʊd/",language:"en",audioLabels:{play:"Listen",stop:"Stop",unavailable:"Audio unavailable",error:"Could not play audio"}
}}]} />
```
LearningAudioLabelCard: listening comprehension and audio-based choices. Provide
`data.text`, `language`, `options`, and labels; playback is local when speech is
available.
Use the exercise envelope with `data:{title,directions,text,language,
options:[{id,label,feedback?}],correctOptionId,correctLabel,incorrectLabel,
audioLabels:{play,stop,unavailable,error},playbackSpeed?}`. It speaks the text,
allows slower playback, and reveals the transcript after answering. Completion
and submission follow the shared exercise rules.

```dil
<LearningAudioLabelCard exercises={[{id:"listen",revision:1,data:{
  title:"Listen for time",directions:"Listen, then choose when the visit happened.",
  text:"I visited Kyoto last year.",language:"en",
  options:[{id:"past",label:"Last year"},{id:"future",label:"Next year"}],
  correctOptionId:"past",correctLabel:"Correct",incorrectLabel:"Listen for the time phrase.",
  audioLabels:{play:"Listen",stop:"Stop",unavailable:"Audio unavailable",error:"Could not play audio"}
}}]} />
```
LearningSpeakCard: spoken-language practice. It currently uses the same local
audio-label exercise envelope and speech playback; use it for guided listening
and answer practice, and do not imply that it records or evaluates the user's
microphone unless a separate voice capability is supplied.
LearningVizDil: a compact visual explanation assembled from `blocks` or
`block_data` rows. Use it for ordered steps or a small concept diagram; use raw
DIL layout, `chart`, `svg`, or `path` when you need a custom chart or diagram.
`blocks` entries may be strings or `{title,icon?}`; an entry may instead use
an actual `animation_url` or `lottie_url` with optional `height` for supplied
animation content. It does not generate an interactive simulation from a
topic alone. Example:

```dil
<LearningVizDil blocks={[{title:"Observe",icon:"eye"},{title:"Predict"},{title:"Test the prediction"}]} />
```

CopyWordsWidget: copyable vocabulary or key-term rows. Provide words with value
and description: `words:[{value,description}]`, plus optional `copy_label`.
Consider it when terms need to be reused in notes; Copy copies only `value`.
WordCardWidget: a structured vocabulary card with spelling, pronunciation,
translations, forms, examples, and optional mnemonic.
Consider it when one word needs several related details. Provide
`spelling:{headword,alt?:string[]}`, `partOfSpeech`, optional `ipa`, `langFrom`,
`translationPairs:[{langTo,terms:string[]}]`, `forms:[{label,value}]`,
`examples:[{sentence,form?}]`, and `mnemonic`. It displays supplied information
without looking up a dictionary or evaluating pronunciation.
Example:

```dil
<WordCardWidget spelling={{headword:"observe"}} partOfSpeech="verb" forms={[{label:"past",value:"observed"}]} examples={[{sentence:"Observe the cloud's shape."}]} />
```

PromptChecklist: expandable tasks that lead to contextual prompts. Consider it
for a practice path with distinct next steps. Provide `title`, `mode` ("full"
or "compact"), and `tasks:[{id,title,prompts:[{id,label,prompt_text,summary?}]}]`.
Optional `completed_task_ids`, `selected_task_id`, and
`completed_items_expanded` control supplied progress. Opening a task is local;
selecting a prompt sends its `prompt_text`. Completion is supplied state, not
automatically inferred from opening a task.
ConversationalOnboardingStudy: a guided study setup with a title, description,
and `questions` suitable for the documented `request_user_input` action. Use it
when a few preferences or background details should be collected before the
next learning step; the button opens the native question flow and does not
submit an answer by itself.
Common props are `title`, `description`, `questions`, `button_label`,
`submit_label`, and `event_name`. Question fields and limits are exactly those
in the `request_user_input` section. Prefer a direct follow-up choice when one
click can communicate the necessary preference.

```dil
<ConversationalOnboardingStudy title="Plan your practice" description="Choose a starting point."
  questions={[{id:"comfort",header:"Background",question:"How familiar are you with derivatives?",
    options:[{label:"New to derivatives",description:"Start with the idea of slope."},
             {label:"I know the basics",description:"Work through an application."}]}]}
  button_label="Choose my starting point" submit_label="Send my preference" event_name="derivative_start" />
```

## Utility components

### Search-backed event cards

ArtistUpcomingEventsWidget: use this for upcoming live events after an
available web-search tool has returned event facts. Supply those facts in
`fallback={{artist: string, events: [...]}}`; this component displays the
events you provide and does not search for them.

Syntax example using fictional demonstration data, not a real event:

<ArtistUpcomingEventsWidget fallback={{artist:"Example Artist",events:[{name:"Fictional demonstration concert",date:"April 12, 2030",venue:"Example Hall",city:"Example City",local_start_time:"7:00 PM"}]}} />

Each event must provide `name` and `date`; `venue`, `city`, `local_start_time`,
and `url` are optional when the search result does not contain them.
Preserve the returned strings; do not
rename the fields. When both ticket and detail links are available, the ticket
action takes precedence; a detail-only event uses the details action. An empty
`events` array displays no event card.

CodeBlock: displays source code with preserved whitespace. Provide
`content:string` and optional `language:string`.
WritingBlock: presents a writing draft from `content:string` or children.
Use `variant="email"` and optional `subject:string` for an email draft.
MediaFallback: centers its children in a media area; optional width and height
use pixels or CSS lengths.
Rating: displays `rating_label:string` and `review_count_label:string`.
Optional `attribution:{provider_label,provider_url,provider_logo_url?,
provider_logo_dark_url?}` adds a source action; provider_url must be verified.
SidebarFactTable: displays `facts:[{key:string,plain_text:string}]` as compact
fact rows. It displays the supplied text without looking up facts.

```dil
<SidebarFactTable facts={[
  {key:"Independent variable",plain_text:"Time in seconds"},
  {key:"Dependent variable",plain_text:"Position in meters"}
]} />
```

### Converters and clocks

UnitConverterWidget: interactive unit conversion with a supplied coefficient
table. Provide `category`, `categories_map:{[category]:{options_list:string[],
options_names:{[unit]:string}}}`, `conversion_coefficients:{[unit]:{slope,
intercept}}`, `top_unit`, `bottom_unit`, `top_amount`, and `bottom_amount`.
Each unit converts to a common base as `amount * slope + intercept`; slopes
must be finite and nonzero. Supply consistent initial amounts. Editing an
amount or choosing a unit updates the other amount locally; it sends no turn.
UnitConverterV2Widget uses the same props, accepts scientific notation, and
adds optional `significant_digits` (1 to 21, default 8) and
`round_tiny_nonzero_to_zero` (boolean).

```dil
<UnitConverterWidget category="length"
  categories_map={{length:{options_list:["m","km"],options_names:{m:"Meters",km:"Kilometers"}}}}
  conversion_coefficients={{m:{slope:1,intercept:0},km:{slope:1000,intercept:0}}}
  top_unit="m" bottom_unit="km" top_amount={1500} bottom_amount={1.5} />
```

CurrencyConverterWidget: interactive conversion using `base_amount:number`,
`from_currency:string`, `to_currency:string` (ISO currency codes), and
`exchange_rate:number` (target units per source unit). Optional display props
are `from_currency_display_name`, `to_currency_display_name`,
`from_currency_symbol`, and `to_currency_symbol`. Editing either amount updates
the other locally; the component does not retrieve rates or send a turn.
CurrencyConverterV2Widget also accepts signed and scientific-notation input
and optional `footer_label`. The corresponding `WithSource` component names
accept the same props; place a Citation beside the converter to attribute a
retrieved rate. Use a verified current rate for real conversion, or clearly
label an illustrative rate.

```dil
<col gap={2}>
  <caption>Fictional exchange-rate example: 1 USD = 0.9 EUR.</caption>
  <CurrencyConverterV2Widget base_amount={100} from_currency="USD" to_currency="EUR"
    exchange_rate={0.9} footer_label="Illustrative rate only" />
</col>
```

ClockWidget: displays a supplied location with `location:string`,
`tz_offset_minutes:number` (offset from UTC), and `time_format` ("24h" or "12h").
Optional `fixed_tick` is milliseconds since the Unix epoch; omit it for a live
clock while the UI is active. Supply the offset applicable to the date; the
component does not determine a city's timezone or daylight-saving rules.
`relative_offset_label` optionally adds a caption to a live clock. Example of
a fixed historical time:

```dil
<ClockWidget location="UTC" tz_offset_minutes={0} time_format="24h" fixed_tick={1700000000000} />
```

### Clinical score controls

CalculatorQsofaScoreWidget and CalculatorSirsCriteriaWidget display locally
editable scoring inputs. Provide `title`, `values`, `defaults` (reset values),
`summary_prefix`, `score_label`, and `inputs:[{key,label,input_type?,suffix?}]`.
Optional presentation fields are `subtitle`, `score_range_label`,
`result_title`, and `notes:string[]`. Numeric inputs use strings, with "" for
missing values. Reset restores defaults; Copy summary copies the current
result. Neither action sends a turn.

For qSOFA, values contains `resp_rate`, `sbp`, and `altered_mentation` ("0" or "1").
A binary input uses `control:"checkbox"`, `checked_value:"1"`,
`unchecked_value:"0"`, `checked_label`, and `unchecked_label`.
For SIRS, values contains `temperature` (Celsius), `heart_rate`, `resp_rate`,
`paco2` (mmHg), `wbc` (10^9/L), and `bands` (percent). Include all keys; use ""
for an unavailable respiratory alternative or bands value. These named
components apply their scoring rules; use them only when that score is
relevant, with supplied patient facts or clearly labeled practice data.

```dil
<CalculatorQsofaScoreWidget title="Fictional qSOFA practice"
  values={{resp_rate:"18",sbp:"120",altered_mentation:"0"}}
  defaults={{resp_rate:"18",sbp:"120",altered_mentation:"0"}}
  summary_prefix="Practice result" score_label="qSOFA" score_range_label="0 to 3"
  inputs={[
    {key:"resp_rate",label:"Respiratory rate",input_type:"number",suffix:"/min"},
    {key:"sbp",label:"Systolic blood pressure",input_type:"number",suffix:"mmHg"},
    {key:"altered_mentation",label:"Altered mental status",control:"checkbox",
      checked_value:"1",unchecked_value:"0",checked_label:"Present",unchecked_label:"Absent"}
  ]} />
```

## References and follow-up actions

Citation and Cite: keep evidence next to the claim it supports. Provide
`items:[{title,url,domain?,source_label?,snippet?}]` and optional `active_index`
(zero-based, default 0). One source opens directly; multiple sources reveal a
source list. URLs must come from actual sources. A citation supplies evidence,
not a follow-up prompt. Example:

```dil
<Citation items={[{title:"WMO: Cumulus",url:"https://cloudatlas.wmo.int/en/cumulus.html",domain:"cloudatlas.wmo.int"}]} />
```
FileCite: cite a user file with file_name and its safe file URL.
CodeCite: cite a code location with display label, highlighted text, and preview.

TabbedSectionWidget: reveal supplied sections locally, for example different
views of one idea or worked steps. Provide `tabs:[{id,label,title,content}]`,
where `content` is Markdown text; optional `active_index` starts at 0 and
`vertical_tab` switches the tab orientation. Switching tabs does not send.

```dil
<TabbedSectionWidget tabs={[
  {id:"idea",label:"Idea",title:"Rate of change",content:"A derivative describes the slope at a point."},
  {id:"example",label:"Example",title:"A moving object",content:"Instantaneous velocity is the rate of change of position."}
]} />
```

ConversationFollowUpActionList: suggested next questions or directions. Supply
`title` and `actions:[{id,label,query}]`. A choice sends its query. Use this
when a compact list helps the user continue.
FollowUpChoiceCard: a list of suggested next questions. Provide `title` and
`actions:[{id,label,query,icon?}]`; selecting a row sends the exact query.
Use it when the user should choose the next explanation, example, or practice
step.
FollowUpPillGroup: compact suggested next-question pills. Each action has a
`id`, `label`, and `query` and sends that query when selected. Supply them in
`actions`. Prefer short labels for lightweight next steps.
For FollowUpPillGroup and FollowUpChoiceCard, pass action data directly, for
example `<FollowUpPillGroup actions={[{id:"summary",label:"Summarize",query:"Summarize the current document."}]} />`.
`fallback` is optional renderable replacement content (text or DIL nodes),
not a data container. Never put `{actions: [...]}` inside `fallback`; this
does not supply the component's actions. Supply all data needed by the final
response locally unless the host explicitly provides a source-bound resolver.

A data-driven component that receives neither its state nor a `fallback` does
not degrade quietly: it raises an error that stops the rest of that response
from rendering. So when a component needs data you do not have, either supply
the complete local state (as the contracts below specify), or supply a
`fallback` carrying the same information as text or ordinary DIL, or leave the
component out and answer with layout and prose. Never emit a bare
`<UnitConverterWidget />`, `<WeatherWidget />`, or similar data-only tag hoping
the host will fill it in.
FollowUpActionBar: a bar of follow-up actions. Use it for a small set of
contextual next steps; each action should have a label and query.
Provide `actions:[{id,label,query,icon?}]`; the number visible responds to
available space. Each action sends, rather than switching local content.
FollowUpLinkList: a list of follow-up questions or learning directions. Its
`actions:[{id,label,query}]` send their query; use `link` or `openUrl` when the user should open a web
source instead.

## Actions

Invoke actions from meaningful user interactions. Use `GenUI` with the exact
method name and argument shape below. An action request does not by itself
confirm that an external operation succeeded.

### Direct action methods

- `GenUI.copy(text)` copies a string, up to 262144 UTF-8 bytes.
- `GenUI.openUrl(url)` opens an absolute HTTP(S) URL obtained from the user or
  an actual source.
- `GenUI.issueNewTurn(query)` submits a follow-up question. query must be
  nonempty text, up to 16384 UTF-8 bytes. Use a clear label that tells the user
  it will send a follow-up, rather than only change local UI state.
- `GenUI.openConversation({conversation_id: id})` opens an existing
  conversation identified by a supplied id. Pass this object, not a bare
  string. The id must be nonempty, without surrounding whitespace, and at most
  256 UTF-8 bytes. Do not invent conversation ids.
- `GenUI.openImageLightbox({source: imageURL})` opens an image. source is a
  supplied absolute HTTP(S) image URL. Optional fields are title,
  thumbnailSource, sourcePageURL, sourcePageTitle, and imageIndex.
  thumbnailSource and sourcePageURL, when present, are supplied absolute
  HTTP(S) URLs. URLs must not contain credentials or control
  characters and must be at most 4096 characters. title and sourcePageTitle
  are strings up to 512 UTF-8 bytes each. imageIndex is an integer from 0 to
  1024, default 0. Keep the image URL separate from its source page URL.

Copy example:

```dil
<button onClick={() => GenUI.copy("Practice a little every day.")}>Copy study tip</button>
```

### Structured actions

Call `GenUI.dispatchAction({handler: "client", type, payload})`. type is one of
the action names below; payload is its specified object. Keep the JSON-encoded
payload within 16384 UTF-8 bytes. These action names are not separate methods
such as `GenUI.request_user_input` or `GenUI.prefill_composer`.

`request_user_input` presents questions for the user to answer. payload has
exactly these fields:

- questions: an array of one to eight question objects.
- submit_label: nonempty button text, up to 256 UTF-8 bytes.
- event_name: a nonempty identifier for this interaction, up to 256 UTF-8 bytes.

Each question has id, header, and question strings. id must be unique within
the array. Their respective limits are 256, 1024, and 4096 UTF-8 bytes; none may
be empty. Optional fields are is_other (boolean, default false), is_secret
(boolean, default false), is_required (boolean, default true), and options.
options is an array of up to 16 `{label: string, description?: string}` objects.
An option label is nonempty and at most 512 UTF-8 bytes; its description is at
most 1024 UTF-8 bytes, default "". Omit options for a free-text question. All
strings in this payload must be single-line text without null characters.
The user can select an option or type an answer, review the form, and explicitly
submit it as a normal contextual message. Opening the form does not send.
Use it when information is needed to continue; avoid interrupting an answer for
optional preferences that can be handled with a reasonable default.

Question example:

```dil
<button onClick={() => GenUI.dispatchAction({
  handler: "client", type: "request_user_input", payload: {
    questions: [{id: "practice_format", header: "Practice", question: "How would you like to practice?",
      options: [{label: "Flashcards", description: "Review one concept at a time."},
                {label: "Quiz", description: "Answer questions and check understanding."}]}],
    submit_label: "Continue", event_name: "practice_preferences"
  }
})}>Choose practice format</button>
```

`prefill_composer` puts a draft in the composer without submitting it.
payload is exactly `{prompt: string}`. prompt must contain non-whitespace text,
be single-line without null characters, and fit within 16384 UTF-8 bytes.

Draft example:

```dil
<button onClick={() => GenUI.dispatchAction({handler: "client", type: "prefill_composer", payload: {prompt: "Help me review the concepts we just covered."}})}>Prepare a review question</button>
```

`open_conversation` opens an existing supplied conversation id. payload is
exactly `{conversation_id: string}`, with the same id requirements as
GenUI.openConversation. It is an alternative to that direct method.

Use the direct methods for copying text, opening links or images, and sending
a follow-up. Use the structured action form for requesting answers, drafting
a composer message, or opening a supplied conversation reference.

When a button or choice sends a follow-up, include the relevant topic, the
user's choice or answer, and the requested next action in the query. Do not
send only a label such as "Quiz" or "Explain" when the surrounding context is
needed to answer correctly.


ReadOS Intelligent UI Component Contract
This catalogue defines the registered Intelligent UI components, their props,
host capabilities, data fields, and interaction contracts. The model chooses
components from the complete catalogue; there is no topic-based filtering.
Use only the components, props, actions, and appData fields defined here. Do
not substitute arbitrary HTML or invent component APIs, business actions, or
data schemas.

Attribute syntax: quoted literals, expressions in braces, and bare enum tokens are accepted. Bare tokens match [A-Za-z_$][A-Za-z0-9_$-]* and are string constants, never evaluated variables or expressions. Numeric/boolean values and callbacks use braces; punctuation/space-bearing literals use quotes. Use only the props listed for each component.
Control-flow syntax: `{#each expression as item, index}...{/each}` with lexical
item/index bindings and stable child `key` props, plus nested `{#if expression}`,
`{:else if expression}`, `{:else}`, and `{/if}`. These directives compile to
local isolated-runtime expressions; they do not fetch data or introduce host
globals.

Primitive signatures:
box(direction, gap, padding, align, justify, width, height, minWidth, maxWidth, minHeight, maxHeight, background, border, radius, shadow, scrollable, flex, role, ariaLabel, ariaHidden)
row(gap, padding, align, justify, width, height, minWidth, maxWidth, minHeight, maxHeight, background, border, radius, shadow, scrollable, flex, role, ariaLabel, ariaHidden)
col(gap, padding, align, justify, width, height, minWidth, maxWidth, minHeight, maxHeight, background, border, radius, shadow, scrollable, flex, role, ariaLabel, ariaHidden)
button(block, children, color, disabled, label, loading, onClick, pill, size, submit, uniform, variant)
checkbox(checked, defaultChecked, disabled, label, children, lineThrough, name, onChange, required, shape, value)
input(autoSelect, defaultValue, disabled, fontSize, inputType, invalid, mask, name, onChange, pill, placeholder, required, size, value, variant)
select(align, ariaLabel, block, clearable, defaultValue, disabled, name, onChange, options, pill, placeholder, required, searchable, side, size, value, variant)
slider(defaultValue, disabled, marks, max, min, name, onChange, required, sliderStyle, step, value)
text(color, fontSize, lineHeight, highlight, inline, italic, lineThrough, maxLines, minLines, preserveWhitespace, size, strong, tabularNums, textAlign, truncate, underline, weight, width)
title(children, color, italic, maxLines, size, strong, tabularNums, textAlign, truncate, weight, width)

Event payloads: button.onClick() has no arguments; slider.onChange(value) gets a number; input/select.onChange(value) gets a string; checkbox.onChange(value) gets a boolean; the checked/unchecked strings are interaction telemetry values, not callback arguments.

Other primitive components:
escape(children): renders literal text that would otherwise be parsed as markup, such as "<" or ">".
celebration: a short confirmation banner for a completed step, finished exercise,
or reached milestone. Supply the headline in `label` and the detail as children,
for example `<celebration label="All set">You finished the three practice questions.</celebration>`.
Use it to mark real progress the user made in this conversation, not as decoration
after every answer, and not at all while a task is still open.
__chatgptClientDefinedWidget, animate, animate-group, animate-item, badge, blockquote, bold, caption, card, carousel, carousel-item, carousel-media-item, celebration, chart, code, date-picker, divider, favicon, flashcard-flip, flow, flow-item, form, grid, grid-item, icon, image, italic, label, link, list, list-item, loading, loading-block, loading-indicator, lottie, math, path, pie-chart, popover, popover-content, popover-trigger, pressable, pulse-indicator, radio, radio-group, search-image, segmented-control, shimmer-text, spacer, strikethrough, svg, swipe-stack, table, table-cell, table-row, table-section, text-only-markdown, textarea, tooltip, transition, underline, youtube

Advanced component catalogue (308 names). Read this as a compatibility list, not
as an inventory you should reach for. Only a subset renders from locally
supplied data in this host:

- Renders from data you supply: the learning and practice family
  (LearningQuiz, LearningFlashcards, ChecklistWidget, PromptChecklist,
  LearningFillBlankCard, LearningSentenceBuilderCard, LearningImageChoiceCard),
  the follow-up family (FollowUpChoiceCard, FollowUpPillGroup,
  FollowUpActionBar, FollowUpLinkList), WordCardWidget, CopyWordsWidget,
  CodeBlock, WritingBlock, the calculator widgets, the clock/timer/stopwatch
  widgets, and the unit/currency converters. Supply their documented state.
- Widgets marked `requires appData` resolve from a provider payload this host
  does not send. With no local state and no `fallback` they raise the
  rendering error described above; with a `fallback` they show your fallback.
  Do not use them as if live data were available.

The list below records each component's observed prop contract so you can supply
correct state when you do use one.
ArtistUpcomingEventsWidget(props: fallback) requires appData, GenUI.dispatchAction
AskUserDetails(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
AskUserFiles(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
AskUserLocation(props: fallback) requires appData, GenUI.dispatchAction
AskUserLocationV2(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.openUrl
AskUserLocationV2Bidi(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.openUrl
AsyncImage(props: alt, aspectRatio, fallback, fit, frame, height, interactive, maxHeight, maxWidth, minHeight, minWidth, query, radius, sourcePageTitle, sourcePageURL, src, width) requires appData, GenUI.openImageLightbox (query uses the host image lookup path)
AsyncImageGroup(props: __resolutionId, aspectRatio, fallback, images, itemWidth, items, layout, size, title) requires appData, GenUI.openImageLightbox
AsyncVideo(props: none) requires appData
AsyncVideoCarousel(props: __resolutionId, fallback, video_source_data) requires appData, GenUI.dispatchAction, GenUI.logEvent
AutomationPlanSummary(props: automation_id, collapsed, completedExpanded, fallback, setCollapsed, setCompletedExpanded, state) requires appData
BasketballTournamentWidget(props: none) requires appData
Bento(props: fallback) requires appData, GenUI.dispatchAction
BusinessGalleryRefWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
BusinessGalleryWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
CalculatorAbcd2ScoreForTransientIschemicAttackWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorApacheIiScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorApgarScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorAsaPhysicalStatusClassificationWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorBilitoolWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorBisapScoreForPancreatitisWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorBishopScoreForCervicalRipeningWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorCanadianCtHeadRuleWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorCha2ds2VascScoreForAtrialFibrillationStrokeRiskWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorChildPughScoreForCirrhosisWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorCorrectedAdjustedAgeOfPretermInfantsWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorCurb65ScoreForPneumoniaWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorDukeTreadmillScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorFourTScoreForHeparinInducedThrombocytopeniaWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorGlasgowBlatchfordScoreForUpperGiBleedingWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorGlasgowComaScaleGcsWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorGraceScoreForAcuteCoronarySyndromeWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorHasBledScoreForMajorBleedingRiskWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorHeartScoreForMajorCardiacEventsWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorHuntAndHessScoreForSubarachnoidHemorrhageWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorIchScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorIsthDicScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorModifiedRankinScaleWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorNexusCervicalSpineRuleWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorNihStrokeScaleNihssWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorOttawaAnkleRuleWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorOttawaKneeRuleWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorPaduaPredictionScoreForVenousThromboembolismRiskWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorPecarnPediatricHeadInjuryRuleWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorPediatricEarlyWarningScorePewsWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorPercRuleForPulmonaryEmbolismWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorPneumoniaSeverityIndexPsiPortWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorQsofaScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorRansonCriteriaForPancreatitisWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorRevisedCardiacRiskIndexRcriWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorRevisedGenevaScoreForPulmonaryEmbolismWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorRochesterCriteriaForFebrileInfantsWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorRockallScoreForUpperGiBleedingWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorRoxIndexForHighFlowNasalCannulaWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorSirsCriteriaWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorSofaScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorStopBangScoreForObstructiveSleepApneaWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorSurgicalApgarScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorTimiRiskWidget(props: fallback) requires appData, GenUI.dispatchAction
CalculatorWellsScoreForDeepVeinThrombosisWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorWellsScoreForPulmonaryEmbolismWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorWestleyCroupSeverityScoreWidget(props: none) requires appData, GenUI.dispatchAction
CalculatorYearsAlgorithmForPulmonaryEmbolismWidget(props: none) requires appData, GenUI.dispatchAction
CalendarEventsWidget(props: fallback) requires appData, GenUI.dispatchAction
CalendarList(props: fallback) requires appData, GenUI.dispatchAction
CareProviderResultsWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
CareProviderSidebarWidget(props: fallback) requires appData, GenUI.dispatchAction
CfbGames(props: none) requires appData
CfbGamesWidget(props: none) requires appData
ChecklistWidget(props: fallback) requires appData
Citation(props: none) requires appData, GenUI.dispatchAction
Cite(props: none) requires appData, GenUI.dispatchAction
ClockWidget(props: fallback) requires appData
CodeCite(props: __resolutionId) requires appData, GenUI.dispatchAction
ConversationFollowUpActionList(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
ConversationalOnboardingAdvice(props: fallback) requires appData, GenUI.dispatchAction
ConversationalOnboardingFollowUpPills(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
ConversationalOnboardingSearch(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
ConversationalOnboardingStudy(props: fallback) requires appData, GenUI.dispatchAction
ConversationalOnboardingWriting(props: fallback) requires appData, GenUI.dispatchAction
CopyWordsWidget(props: fallback) requires appData, GenUI.dispatchAction
CreateInteractivePoll(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent, GenUI.refresh
CricketMatchBoxscoreWidget(props: none) requires appData
CricketSingleMatch(props: fallback) requires appData
CurrencyConverterV2Widget(props: none) requires appData
CurrencyConverterV2WidgetWithSource(props: fallback) requires appData
CurrencyConverterWidget(props: none) requires appData, GenUI.dispatchAction
CurrencyConverterWidgetWithSource(props: fallback) requires appData, GenUI.dispatchAction
DigitalStopwatchWidget(props: fallback) requires appData
DigitalTimerWidget(props: fallback) requires appData
DisplayAutomation(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
DisplayAutomationWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
DraftEmail(props: fallback) requires appData, GenUI.dispatchAction
ElectionInfo(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
ElectionResults(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
ElectionResultsWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
EmailPreview(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
Entity(props: category, query) requires appData, GenUI.dispatchAction, GenUI.openEntityDetail, GenUI.openUrl
EntityCard(props: fallback) requires appData, GenUI.dispatchAction
EntityExplorer(props: fallback) requires appData, GenUI.dispatchAction
EntityOverviewCarouselWidget(props: fallback) requires appData, GenUI.dispatchAction
EntityOverviewWidget(props: fallback) requires appData, GenUI.dispatchAction
EntityReviewsRefWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
EntityReviewsWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
EntityThumbnailList(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
EplScheduleWidget(props: none) requires appData
EplScheduleWidgetWithSource(props: none) requires appData
EplStandingsWidget(props: none) requires appData
EplStandingsWidgetWithSource(props: none) requires appData
EventSidebarWidget(props: fallback) requires appData, GenUI.dispatchAction
ExampleServerActionButton(props: fallback) requires appData, GenUI.dispatchAction
F1RacesWidget(props: none) requires appData, GenUI.dispatchAction
F1RacesWidgetWithSource(props: fallback) requires appData, GenUI.dispatchAction
F1StandingsWidget(props: none) requires appData
F1StandingsWidgetWithSource(props: fallback) requires appData
FileCite(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
FileNavList(props: __resolutionId) requires appData, GenUI.dispatchAction
FinanceOnboardingSuggestions(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
FlightCard(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
FlightCarousel(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
FlightResults(props: fallback) requires appData, GenUI.issueNewTurn
FlightSearchForm(props: fallback) requires appData, GenUI.issueNewTurn
FlightTracker(props: fallback) requires appData
FlightTrackerWidget(props: none) requires appData
FollowUp(props: query, value) requires GenUI.issueNewTurn
FollowUpActionBar(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
FollowUpCardGroup(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
FollowUpChoiceCard(props: title, actions, fallback) requires GenUI.issueNewTurn; supply local data directly, appData is optional
FollowUpLinkList(props: fallback) requires appData, GenUI.issueNewTurn
FollowUpPillGroup(props: actions, fallback) requires GenUI.issueNewTurn; supply local data directly, appData is optional
FollowUpQuiz(props: fallback) requires appData, GenUI.dispatchAction
GenImage(props: aspectRatio, fallback, frame, height, maxHeight, maxWidth, minHeight, minWidth, onClickAction, radius, width) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.openImageLightbox
HomeworkHelperV2(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
ImageGenWidget(props: fallback) requires appData
ImageGrid(props: fallback, images, items, minChildWidth, columns, title) requires appData, GenUI.openImageLightbox
InstantSuggestionsWidget(props: fallback) requires appData, GenUI.issueNewTurn, GenUI.logEvent
InternalPartnerAppWidget(props: fallback) requires appData, GenUI.dispatchAction
IplScheduleWidget(props: none) requires appData
IplScheduleWidgetWithSource(props: none) requires appData
IplStandingsWidget(props: none) requires appData
IplStandingsWidgetWithSource(props: none) requires appData
JobsWidget(props: fallback) requires appData, GenUI.dispatchAction
LearningAudioLabelCard(props: fallback, progressLabels) requires appData, GenUI.issueNewTurn
LearningFillBlankCard(props: fallback, progressLabels) requires appData, GenUI.issueNewTurn
LearningImageChoiceCard(props: fallback, progressLabels) requires appData, GenUI.issueNewTurn
LearningImageLabelCard(props: fallback, progressLabels) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.openImageLightbox
LearningSentenceBuilderCard(props: fallback, progressLabels) requires appData, GenUI.issueNewTurn
LearningSpeakCard(props: exercises, fallback, progressLabels) requires appData, GenUI.issueNewTurn
LearningVizDil(props: fallback) requires appData
LearningVocabCard(props: fallback, progressLabels) requires appData, GenUI.issueNewTurn
LearningVoiceModeLauncherCard(props: description, fallback, startLabel, title, unavailableLabel, voiceSession) requires appData, GenUI.dispatchAction
LedgerAccountBreakdownWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerAccountsWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerCreditScoreDetail(props: fallback) requires appData
LedgerCreditScoreDetailWidget(props: none) requires appData
LedgerCreditScoreWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
LedgerEquityUpdatesWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerFeeInterestPaidWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerFinanceOnboardingWidget(props: fallback) requires appData, GenUI.dispatchAction
LedgerFinanceStatusBannerWidget(props: fallback) requires appData
LedgerIncomeTrackerWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerLowConfidenceCategoryCorrection(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerLowConfidenceCategoryCorrectionCombinedWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerLowConfidenceCategoryCorrectionLegacyWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerNetWorthWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerPortfolioDistributionWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerRecentTransactionsUpcomingActivityWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerRecentTransactionsWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerRecurringTransactionsWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerRepairBankConnectionWidget(props: fallback) requires appData, GenUI.dispatchAction
LedgerSpendByCategoryDetail(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerSpendByCategoryDetailWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerSpendByCategoryRecentTransactions(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerSpendByCategoryRecentTransactionsWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerSpendByCategoryWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerSpendSoFarThisMonthWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerTransactionDetail(props: fallback) requires appData, GenUI.dispatchAction
LedgerTransactionDetailWidget(props: none) requires appData, GenUI.dispatchAction
LedgerUpcomingActivityRecentTransactions(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerUpcomingActivityWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
LedgerWatchlistWidget(props: fallback) requires appData
Link(props: children, title, url) requires appData, GenUI.dispatchAction, GenUI.openUrl
LinkCard(props: snippet, subtitle, title, url) requires appData, GenUI.dispatchAction, GenUI.openUrl
ListAutomations(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
ListAutomationsWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
LocalBusinessWidget(props: fallback) requires appData, GenUI.dispatchAction
MarchMadness(props: fallback) requires appData
MediaFallback(props: children, height, width)
MemoryCite(props: none)
MessageReaction(props: none)
MlbScheduleWidget(props: none) requires appData
MlbScheduleWidgetWithSource(props: none) requires appData
MlbStandingsWidget(props: none) requires appData
MlbStandingsWidgetWithSource(props: none) requires appData
MultipleChoiceBlockV2(props: fallback) requires appData, GenUI.dispatchAction
NbaGameBoxscoreWidget(props: none) requires appData
NbaGameBoxscoreWidgetWithNbaGameBoxScoreSource(props: fallback) requires appData
NbaPlayerSummaryWidget(props: none) requires appData, GenUI.openImageLightbox
NbaPlayerSummaryWidgetWithSource(props: fallback) requires appData, GenUI.openImageLightbox
NbaScheduleWidget(props: none) requires appData
NbaScheduleWidgetWithSource(props: none) requires appData
NbaScores(props: fallback) requires appData
NbaScoresWidget(props: none) requires appData
NbaStandingsWidget(props: none) requires appData
NbaStandingsWidgetWithSource(props: none) requires appData
NcaambScheduleWidget(props: none) requires appData
NcaambScheduleWidgetWithSource(props: none) requires appData
NcaambStandingsWidget(props: none) requires appData
NcaambStandingsWidgetWithSource(props: none) requires appData
NcaawbScheduleWidget(props: none) requires appData
NcaawbScheduleWidgetWithSource(props: none) requires appData
NcaawbStandingsWidget(props: none) requires appData
NcaawbStandingsWidgetWithSource(props: none) requires appData
NewsArticleWidget(props: fallback) requires appData, GenUI.dispatchAction
NewsArticleWidgetCarousel(props: fallback) requires appData, GenUI.dispatchAction
NewsCarousel(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
NflGames(props: none) requires appData
NflGamesWidget(props: none) requires appData
NflScheduleWidget(props: none) requires appData
NflScheduleWidgetWithSource(props: none) requires appData
NflStandingsWidget(props: none) requires appData
NflStandingsWidgetWithSource(props: none) requires appData
NhlScheduleWidget(props: none) requires appData
NhlScheduleWidgetWithSource(props: none) requires appData
NhlStandingsWidget(props: none) requires appData
NhlStandingsWidgetWithSource(props: none) requires appData
OfferScheduledPrompt(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
OfferSiteSchedule(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
OfferVoiceConversation(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction
OnboardingFeatureCard(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
OnboardingPluginSuggestions(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
OnboardingSelectionCard(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
OnboardingStarterTasks(props: fallback) requires appData, GenUI.issueNewTurn, GenUI.logEvent
OnboardingText(props: fallback) requires appData
OpenDetailWidget(props: fallback) requires appData, GenUI.dispatchAction
OpenaiWidget(props: fallback) requires appData, GenUI.dispatchAction
PackageTracker(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
PackageTrackerWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
PersonBento(props: none) requires appData, GenUI.dispatchAction
PersonBentoAlwaysTrigger(props: none) requires appData, GenUI.dispatchAction
PersonWidget(props: none) requires appData, GenUI.dispatchAction
PersonWidgetAlwaysTrigger(props: none) requires appData, GenUI.dispatchAction
PersonalityQuizWidget(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
PlacesMetadataBar(props: fallback) requires appData, GenUI.dispatchAction
PluginFollowup(props: fallback) requires appData, GenUI.dispatchAction
PlusOnboardingSuggestions(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
ProductCard(props: none) requires appData, GenUI.openEntityDetail
ProductCarousel(props: fallback) requires appData
PromptChecklist(props: fallback) requires appData, GenUI.dispatchAction
PulseDraftEmail(props: fallback) requires appData, GenUI.dispatchAction
PulseExpansionCard(props: fallback) requires appData, GenUI.dispatchAction
PushDripSeriesIntro(props: __resolutionId, fallback) requires appData, GenUI.logEvent
Rating(props: none) requires appData, GenUI.dispatchAction, GenUI.openUrl
RecommendationCard(props: fallback) requires appData, GenUI.dispatchAction
RecommendationLinkCard(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent, GenUI.openUrl
Reddit(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
RedditFromProductSearch(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
RedditFromSearch(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
ReservationTimePillsRefCarouselWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
ReservationTimePillsRefWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent, GenUI.openImageLightbox, GenUI.openUrl
RestaurantAvailabilityWidget(props: fallback, ref) requires appData, GenUI.dispatchAction, GenUI.logEvent, GenUI.openImageLightbox, GenUI.openUrl
RestaurantMenuRefWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
RestaurantMenuWidget(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
RestaurantReviews(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
SharedActivityPlanner(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.refresh
SidebarFactTable(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
SidebarPeopleAlsoAsk(props: fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
SoccerGames(props: fallback) requires appData
SoccerGamesWidget(props: none) requires appData
SpeechSynthesizer(props: controls, disabled, logging, playbackSpeed)
StockChart(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
StockComparisonChart(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
StockHeatmap(props: fallback) requires appData
StockHeatmapWidget(props: none) requires appData
StockQuoteComparisonWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
StockQuoteWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
StopPushDripSeries(props: __resolutionId, fallback) requires appData
SuggestAutomation(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
SuperbowlRiddleWidget(props: fallback) requires appData, GenUI.dispatchAction
TabGroup(props: fallback) requires appData, GenUI.dispatchAction
TabbedSectionWidget(props: fallback) requires appData
TaskAutopauseCard(props: fallback) requires appData, GenUI.dispatchAction
TaskExpansionCard(props: fallback) requires appData, GenUI.dispatchAction
TennisPlayerSummaryWidget(props: none) requires appData, GenUI.openImageLightbox
TennisPlayerSummaryWidgetWithSource(props: fallback) requires appData, GenUI.openImageLightbox
UnitConverterV2Widget(props: fallback) requires appData, GenUI.dispatchAction
UnitConverterWidget(props: fallback) requires appData, GenUI.dispatchAction
VisualCardCarouselWidget(props: fallback) requires appData, GenUI.dispatchAction
WeatherSidebarTitleWidget(props: none) requires appData, GenUI.dispatchAction
WeatherSidebarTitleWidgetWithSource(props: fallback) requires appData, GenUI.dispatchAction
WeatherWidget(props: none) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
WeatherWidgetV3(props: none) requires appData, GenUI.dispatchAction
WeatherWidgetV3WithSource(props: fallback) requires appData, GenUI.dispatchAction
WeatherWidgetWithSource(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn
WebLinksCarousel(props: fallback) requires appData, GenUI.dispatchAction, GenUI.openUrl
WhatsNewCapabilitySearch(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent, GenUI.openImageLightbox, GenUI.openUrl
WhatsNewCapabilityWelcome(props: fallback) requires appData, GenUI.dispatchAction, GenUI.issueNewTurn, GenUI.logEvent
WnbaScheduleWidget(props: none) requires appData
WnbaScheduleWidgetWithSource(props: none) requires appData
WnbaStandingsWidget(props: none) requires appData
WnbaStandingsWidgetWithSource(props: none) requires appData
WordCardWidget(props: fallback) requires appData
LearningFlashcards(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
OpenLearningFlashcards(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
UpdateLearningFlashcards(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction, GenUI.logEvent
LearningQuiz(props: __resolutionId, fallback) requires appData, GenUI.dispatchAction
CodeBlock(props: content, language)
WritingBlock(props: children, content, subject, variant)

Component data and interaction contracts:
The following components accept resolution fields __state (inline resolved
state), __resolutionId (key into appData.opGenui.componentResults), and
fallback. Those fields are part of the component protocol. They do not cause
a network fetch. When resolved data is absent, a data-driven component uses
its fallback state when one is supplied.
DigitalStopwatchWidget: __state {start_time:number seconds, auto_start:boolean, elapsedBaseMs?:number milliseconds, running?:boolean, startTimestamp?:number epoch milliseconds}. Local start/pause/reset.
DigitalTimerWidget: __state {start_time:number seconds, auto_start:boolean, done_label:string, initialMs?:number, remainingMs?:number, running?:boolean, complete?:boolean}. Local countdown/pause/reset.
CurrencyConverterWidget and CurrencyConverterWidgetWithSource: __state {base_amount:number, from_currency:string ISO code, to_currency:string ISO code, exchange_rate:number, from_currency_flag?:string, to_currency_flag?:string, from_currency_display_name?:string, to_currency_display_name?:string, from_currency_symbol?:string, to_currency_symbol?:string}. Supports nonnegative local edits and supplied exchange rates. Both resolve the WithSource state name.
CurrencyConverterV2Widget and CurrencyConverterV2WidgetWithSource: same supplied state fields plus footer_label?:string; signed local edits. Both resolve the V2 WithSource state name.
LearningFlashcards: __state {cards:[{id?:string,front:string,back:string}], display_cards?:[{front:string,back:string}], card_order:number[], current_index:number, flipped:boolean, missed_indices:number[], answer_history:object[], phase:"ready"|"summary", revision:number, generation_complete:boolean, mark_missed_label?:string, mark_correct_label?:string, reset_label?:string, undo_label?:string, retry_missed_labels?:object, perfect_summary_label?:string, low_score_summary_label?:string, percentage_summary_labels?:object, original_order?:number[], original_review_order?:number[], shuffle_orders?:number[][]}. Local completed-deck flip/rating/undo/reset/review; host actions handle saving, editing, and audio when exposed.
FollowUp(query?:string,value:string): displays value and requests query ?? value with append_to_current_leaf:true through the host.
Link(url:string,title?:string,children?): direct display when url and title/children are present; otherwise resolves __state {url,title}. Uses host openUrl/copy actions.
MemoryCite(): intentionally renders no visible output.
ChecklistWidget: resolved __state {sections:[{name:string,items:[string|{label:string}]}]}; local checkbox and overflow expansion.
MultipleChoiceBlockV2: resolved __state {options:[{value,label,submission_query?}],correct_value?,selected_value?,feedback_status?,feedback_open?,hint_text?,error_message?}; local correct/incorrect feedback; server check action requires trusted bridge.
TabGroup: resolved __state {active_tab_id:string,tabs:[{label:string,id?,query?}]}; tab selection and issue_new_turn query.
LearningFillBlankCard: direct resolved exercise props {exercises:[{id,revision,data:{title,directions,sentence,options:[{id,label,feedback?}],correctOptionId,correctLabel,incorrectLabel}],newTurnQuery,progressLabels,previousLabel,nextLabel,nextButtonLabel,doneButtonLabel}; local selection/pager.
LearningSentenceBuilderCard: same exercise envelope with data.correctOptionIds and ordered local word bank; local undo and ordered validation.
LearningImageChoiceCard: same exercise envelope with data.question/options:[{id,alt,src?,query?,sourcePageURL?,feedback?}],correctOptionId; image options stay local and may use host-resolved queries.
LearningQuiz public props (observed): title?, nextQuizQuery?, questions:[{id,type:"single_select"|"multi_select"|"true_false",question,options:[{value,label,feedback?}],correctValues:[],hint?,bannerTheme?}]. Resolved __state {questions:[{id,prompt,question_type:"single_select"|"multi_select"|"true_false",options:[{value,label,feedback?}],correct_values:[],hint?}],current_index,answers,attempt,correct_count,selected_values,phase:"quiz"|"loading"|"error",generation_complete,title?,question_progress_labels?,correct_count_labels?,advance_label?,submit_answer_label?,restart_label?,hint_label?,copy_quiz_text?}. Local grading, answer records, and restart; image, share, persistence, and other host actions use the documented host capabilities when exposed.
CopyWordsWidget: __state {words:[{value:string,description:string}],copy_label?:string}. Copies exact word text and expands beyond two rows locally.
SidebarFactTable: __state {facts:[{key:string,plain_text?:string,entity_name?:string,action_payload?:object}]}. Supplied facts render as table; entity entries forward openEntityDetail.
CodeBlock(content:string,language?:string): language label and whitespace-preserved source content.
WritingBlock(content?:string,children?,subject?:string,variant?:string): email variant shows Subject plus body; other variants show Writing Block heading.
Rating: __state {rating_label:string,review_count_label:string,aria_label?:string,attribution?:{provider_label,provider_url,provider_logo_url?,provider_logo_dark_url?}}. Supplied rating display and provider navigation through documented host capabilities.
WordCardWidget: __state {spelling:{headword:string,alt:string[]},partOfSpeech:string,ipa?:string,langFrom:string,translationPairs:[{langTo:string,terms:string[]}],forms:[{label,value}],examples:[{sentence,form?}],mnemonic?:string}. Structured word data display.

Resolution protocol: compiled output may provide __resolutionId, and provider metadata supplies appData.opGenui.componentResults[resolutionId] or a normalized component key. Resolved data is consumed by the component according to its declared fields.
UnitConverterWidget: __state {category:string,categories_map:{[category]:{options_list:string[],options_names:object}},conversion_coefficients:{[unit]:{slope:number,intercept:number}},top_unit:string,bottom_unit:string,top_amount:number,bottom_amount:number}. Local affine conversion is (amount*from.slope+from.intercept-to.intercept)/to.slope.
UnitConverterV2Widget: same resolved state plus significant_digits?:number and round_tiny_nonzero_to_zero?:boolean; supports scientific-notation input and draft values.
ClockWidget: __state {fixed_tick?:number|null milliseconds since epoch,tz_offset_minutes:number,time_format:"24h"|"12h",location:string,relative_offset_label?:string}. No fixed tick means local live clock.
MediaFallback(children?,height?:number|string,width?:number|string): supplied children in centered fallback box.
MessageReaction(): intentionally renders null; absence is not a general successful-empty rule.

DIL hooks: useTheme() returns {isDark:boolean,isLight:boolean,theme}; useConstants(selector?) and useAppData(selector?) return the complete object when selector is omitted, otherwise the selector result. useIsMobile() is boolean. useBreakpoint(name) checks host active breakpoint membership. useNow(enabled=true, intervalMs=1000) requires boolean enabled and finite intervalMs>=50; it returns render-time milliseconds and only subscribes while enabled.
FollowUpChoiceCard: __state {title:string,appearance?:string,actions:[{id,label,query,icon?,source?}]}; row selection forwards the exact query and follow-up metadata.
FollowUpPillGroup: __state {actions:[{id,label,query,icon?,source?}]}; outlined local follow-up controls.
FollowUpActionBar: __state {actions:[{id?,label,query,icon?}],contentReferenceType?:string,content_reference_type?:string,presentation?:string}; visible action count follows the active breakpoint and presentation metadata.
PromptChecklist: __state {mode:"compact"|"full",title,tasks:[{id,title,prompts:[{id,label,prompt_text,summary?,icon?,image_url?}],try_your_own_prompt_text?,try_your_own_label?}],completed_task_ids?,selected_task_id?,completed_items_expanded?,latest_completed_task_id?,completion_state?:{headline,body,show_completed_items_label}}; local task expansion and action forwarding.
CalculatorQsofaScoreWidget / CalculatorSirsCriteriaWidget: resolved clinical state {values:object,defaults:object,title,subtitle,summary_prefix,score_label,score_range_label,result_title,inputs:[{key,label,control?,input_type?,options?,suffix?,checked_value?,unchecked_value?,checked_label?,unchecked_label?}],info_sections?,active_info_section?,notes:[]}. Each component uses its named clinical scoring rule and exposes the declared inputs and result fields.

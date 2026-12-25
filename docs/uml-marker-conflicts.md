# A zone border can hide a UML marker without a warning

Status: open.

In a live test, the dashed border of a zone ran through the hollow triangle of a UML realization.
The triangle became hard to tell from the border, and the checker reported zero conflicts.

## Reproduce

```text
view uml-marker
add class contract "«interface» ICatalogRepository" at=530,210 w=320 h=102
add class postgres "PostgresCatalogRepository" at=1070,225 w=310 h=102
add zone domain "Domain" around=contract pad=25
link postgres --> contract id=realizes end=triangle
fit
```

The arrow ends at x=857. The triangle reaches about 17 px back toward the source, near x=874, and the
zone's right border sits at x=875. Stroke width and wobble can make the two lines touch.
`edgePath` returns `hits: []` and the checker returns `conflicts: []`.

## Where to fix it

`edgePath` in `public/geom.js` treats zones as passive, which is what allows links between groups. The
checker looks at the arrow's center line, not at the area its marker covers. Markers are drawn by
`tipMarks` in `public/app.js`.

Share the marker sizes between drawing and checking, then test the marker against the zone's outline
with some slack for the stroke. The warning should name the edge, the zone and the affected end.

## Done when

- The script above reports the marker being too close to the border.
- An arrow that crosses a border away from its marker is still valid.
- The gallery keeps its links between zones, C4 examples included.

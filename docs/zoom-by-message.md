# Zooming in on one message of a sequence

Lifelines span the whole diagram, so framing one shows everything and leaves labels small. Zoom on the
message instead, using its link id.

```text
view checkout
add lifeline web "Web" at=80,60
add lifeline api "API" at=480,60
link web -> api "POST /orders" y=auto id=create
link api --> web "201 Created" y=auto id=created
zoom create
zoom created
zoom out
```

`zoom` accepts one or more ids and frames them together. Use `zoom at=x,y w=500 h=300` for a free
rectangle. With `await` at the end, the answer returns after the camera stops moving.

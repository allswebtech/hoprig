# The design file

One file per product or redesign, `docs/design/<name>.md`. Fill only the parts the job needs. Mark every row of what
another product does as seen (a page or a picture shows it) or guessed (and say from what); never mix the two.

```markdown
# <name>: design

## Job
Who uses it, on which devices, the one job of each screen. Size: small, medium or large.

## Sources
| # | What (public page, store listing, picture, the user's own screens) | Where (address or file name) | Read on |

## Screens
| Screen | Its one job | Parts (components) | Data shown | Primary action | States (empty, loading, error, success) | Seen or guessed | Source # |

## Flows
### <flow name>
Start: <screen>. Steps: <screen> > <action> > <screen> > ... (n steps).
Filled in for the user: ... Can fail at: ...
In a redesign: the flow as it is now, and the same list after the build. They match, unless the user agreed a change.

## Components
| Component | Variants | States | Used on |

## Data model
| Thing | Fields seen | Belongs to, or has | Shown on |

## Patterns taken (in our words)
| Pattern | Seen at (source #) | Why it helps | How ours does it |

## Not taken
The names, logos, art, icons, photos and text of the products studied: none of them is in the build.

## Tokens
Theme file: <path>.
| Font family | Role | Weights | Licence | Source |
| Text or part | On | Ratio | Needs | Pass |   (light; again for dark)

## Build
| Screen | Built | Pictures read (phone, desktop) |
```

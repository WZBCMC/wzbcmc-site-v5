'use strict';
// Public URL paths, excluding content negotiation sidecars and Astro pages.
// Keep both Nginx location patterns in sync (delivery.test.cjs).
const asset =
  /^(?:(?:sample[/])?(?:(?:chunks[/]z[1-5]-[0-9a-f]{20}[.]ci)|(?:textures[/][0-9]+x[0-9]+-[0-9]+[.](?:bin|png))|(?:(?:day|night)[/][0-9]+_[0-9]+[.]webp)|thumb[.]webp|shell[/](?:atlas|campus|horizon)[.]bin|ground-height[.]bin|(?:manifest|map-meta|landmarks|routes|materials|lamps)[.]json)|(?:oblique[/](?:day|dusk|night|rain)[/](?:[0-3][/][0-9]+_[0-9]+|thumb)[.]webp|oblique[/]hit[.]png))$/;
module.exports = { asset };

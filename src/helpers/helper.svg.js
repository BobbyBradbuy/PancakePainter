/** Import printable SVG geometry without attaching the original SVG to the app. */
"use strict";

var svgNS = 'http://www.w3.org/2000/svg';
var xlinkNS = 'http://www.w3.org/1999/xlink';
var elements = ('svg g defs path rect circle ellipse polygon polyline line ' +
  'linearGradient radialGradient stop clipPath symbol use').split(' ');
var geometry = ('d points x y x1 y1 x2 y2 width height cx cy r rx ry ' +
  'viewBox transform gradientTransform gradientUnits fx fy offset ' +
  'clipPathUnits').split(' ');
var paint = ('fill stroke color opacity fill-opacity stroke-opacity ' +
  'fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin ' +
  'display visibility clip-path stop-color stop-opacity').split(' ');
var reference = /^url\(\s*["']?#([^\s()"']+)["']?\s*\)$/i;
var colorValue = /^(?:[a-zA-Z]+|#[\da-f]{3,8}|(?:rgba?|hsla?)\([\d.,%+\-\s]+\))$/i;
var importSequence = 0;

function declarations(text) {
  var result = Object.create(null);
  (text || '').split(';').forEach(function(pair) {
    var colon = pair.indexOf(':');
    if (colon < 0) return;
    var name = pair.slice(0, colon).trim().toLowerCase();
    result[name] = pair.slice(colon + 1).replace(/\s*!important\s*$/i, '').trim();
  });
  return result;
}

function svgStyles(source, report) {
  // Common exporter styles use class or element selectors. Resolve them on
  // the detached document so no imported stylesheet touches the editor.
  var rules = [];
  var styles = new Map();
  Array.prototype.forEach.call(source.querySelectorAll('style'), function(node) {
    var css = node.textContent.replace(/\/\*[\s\S]*?\*\//g, '');
    if (/@/.test(css)) {
      report.omitted = true;
      return;
    }
    css.replace(/([^{}]+)\{([^{}]*)\}/g, function(_, selectors, block) {
      selectors.split(',').forEach(function(selector) {
        selector = selector.trim();
        if (!/^[\w.#*>+~\s-]+$/.test(selector)) {
          report.omitted = true;
          return;
        }
        var ids = (selector.match(/#/g) || []).length;
        var classes = (selector.match(/\./g) || []).length;
        var tags = (selector.match(/(?:^|[\s>+~])[a-z]/gi) || []).length;
        rules.push({selector: selector, values: declarations(block),
          priority: ids * 10000 + classes * 100 + tags, order: rules.length});
      });
      return '';
    });
  });
  rules.sort(function(a, b) {
    return a.priority - b.priority || a.order - b.order;
  }).forEach(function(rule) {
    var matches;
    try {
      matches = source.querySelectorAll(rule.selector);
    } catch (error) {
      report.omitted = true;
      return;
    }
    Array.prototype.forEach.call(matches, function(node) {
      styles.set(node, Object.assign(styles.get(node) || {}, rule.values));
    });
  });
  return styles;
}

function sanitize(source, report) {
  var ids = Object.create(null);
  var prefix = 'pancake-svg-' + (++importSequence) + '-';
  Array.prototype.forEach.call(source.querySelectorAll('[id]'), function(node, i) {
    if (node.localName !== 'clipPath' ||
        node.getAttribute('clipPathUnits') !== 'objectBoundingBox') {
      ids[node.getAttribute('id')] = prefix + i;
    }
  });
  var styles = svgStyles(source, report);

  function copy(node, inheritedColor) {
    var name = node.localName;
    if (elements.indexOf(name) === -1 || node.namespaceURI !== svgNS &&
        node.namespaceURI !== null) {
      if (!/^(title|desc|metadata|style)$/.test(name)) report.omitted = true;
      return null;
    }

    var target = source.createElementNS(svgNS, name);
    var style = Object.assign({}, styles.get(node),
      declarations(node.getAttribute('style')));
    function value(key) {
      return style[key] || node.getAttribute(key);
    }

    if (value('display') === 'none') return null;
    if ((value('mask') && value('mask') !== 'none') ||
        value('clipPathUnits') === 'objectBoundingBox') {
      report.omitted = true;
      return null;
    }
    if ((value('filter') && value('filter') !== 'none') ||
        (value('stroke-dasharray') && value('stroke-dasharray') !== 'none')) {
      report.omitted = true;
    }
    if (value('clip-path') && value('clip-path') !== 'none') {
      var clip = reference.exec(value('clip-path'));
      if (!clip || !ids[clip[1]]) {
        report.omitted = true;
        return null;
      }
    }

    var id = ids[node.getAttribute('id')];
    if (id) target.setAttribute('id', id);
    var href = node.getAttribute('href') || node.getAttributeNS(xlinkNS, 'href');
    if (href && /^(use|linearGradient|radialGradient)$/.test(name)) {
      if (href.charAt(0) !== '#' || !ids[href.slice(1)]) {
        report.omitted = true;
        return null;
      }
      target.setAttributeNS(xlinkNS, 'xlink:href', '#' + ids[href.slice(1)]);
    }

    geometry.forEach(function(key) {
      if (value(key)) target.setAttribute(key, value(key));
    });
    var currentColor = value('color') || inheritedColor;
    if (!colorValue.test(currentColor) || /^currentcolor$/i.test(currentColor)) {
      currentColor = inheritedColor;
    }
    paint.forEach(function(key) {
      var setting = value(key);
      if (!setting || key === 'color') return;
      if (key === 'fill' || key === 'stroke' || key === 'clip-path' ||
          key === 'stop-color') {
        var local = reference.exec(setting);
        if (local && ids[local[1]]) {
          setting = 'url(#' + ids[local[1]] + ')';
        } else if (local || !colorValue.test(setting)) {
          report.omitted = true;
          return;
        } else if (/^currentcolor$/i.test(setting)) {
          setting = currentColor;
        }
      }
      target.setAttribute(key, setting);
    });
    // Paper.js 0.10 stretches a viewBox to the declared width and height.
    // Keep the SVG geometry proportional before fitting it on the griddle.
    if (name === 'svg' && value('viewBox')) {
      var box = value('viewBox').trim().split(/[\s,]+/).map(Number);
      if (box.length !== 4 || !box.every(isFinite) || box[2] <= 0 || box[3] <= 0) {
        throw new Error('Invalid SVG viewBox');
      }
      target.setAttribute('width', box[2]);
      target.setAttribute('height', box[3]);
    }
    // Paper expects these attributes to exist when parsing vector paths.
    if ((name === 'path' && !target.getAttribute('d')) ||
        (/^(polygon|polyline)$/.test(name) &&
        !/\d/.test(target.getAttribute('points') || ''))) return null;
    Array.prototype.forEach.call(node.childNodes, function(child) {
      if (child.nodeType === 1) {
        var clean = copy(child, currentColor);
        if (clean) target.appendChild(clean);
      }
    });
    return target;
  }

  var root = copy(source.documentElement, 'black');
  if (root && !root.hasAttribute('fill')) root.setAttribute('fill', 'black');
  return root;
}

function tone(color, opacity) {
  return 1 - (1 - color.gray) * color.alpha * opacity;
}

function colorTone(color, opacity) {
  if (!color.gradient) return tone(color, opacity);
  var stops = color.gradient.stops;
  if (!stops.length) return 1;
  // A single batter shade represents each SVG gradient. Weight the colors by
  // how much of the gradient they occupy, including transparent stops.
  var previous = tone(stops[0].color, opacity * color.alpha);
  var position = 0;
  var total = 0;
  stops.forEach(function(stop, index) {
    var offset = stop.offset == null ? index / Math.max(stops.length - 1, 1) :
      Math.max(position, Math.min(1, stop.offset));
    var next = tone(stop.color, opacity * color.alpha);
    total += (offset - position) * (previous + next) / 2;
    previous = next;
    position = offset;
  });
  return total + (1 - position) * previous;
}

function hasPaint(color) {
  return color && color.alpha > 0 && (!color.gradient ||
    color.gradient.stops.some(function(stop) { return stop.color.alpha > 0; }));
}

module.exports = function(paper, Parser) {
  function toWorld(item) {
    var copy = item instanceof paper.Shape ? item.toPath(false) :
      item.clone(false);
    if (item.parent) copy.transform(item.parent.globalMatrix);
    copy.applyMatrix = true;
    return copy;
  }

  function close(item) {
    if (item.children) item.children.forEach(close);
    else item.closed = true;
    return item;
  }

  function hasGeometry(item) {
    return !!item && (item.children ? item.children.some(hasGeometry) : item.length > 0);
  }

  function clipShape(item) {
    if (item instanceof paper.PathItem || item instanceof paper.Shape) {
      return close(toWorld(item));
    }
    return (item.children || []).map(clipShape).filter(Boolean).reduce(
      function(a, b) { return a ? a.unite(b) : b; }, null);
  }

  function paintPaths(layer, root, report) {
    var palette = paper.pancakeShades;
    var shades = palette.map(function(color) { return new paper.Color(color).gray; });
    var fills = [];

    function paintItem(item, color, opacity, filled, clips) {
      if (!hasPaint(color) || (!filled && !item.strokeWidth)) return;
      var sourceTone = colorTone(color, opacity);
      var index = shades.reduce(function(best, level, i) {
        return Math.abs(level - sourceTone) < Math.abs(shades[best] - sourceTone) ? i : best;
      }, 0);
      var vector = toWorld(item);
      if (filled) {
        close(vector);
        clips.forEach(function(mask) { vector = vector.intersect(mask); });
        addPaths(vector, index, true);
      } else if (clips.length) {
        var contours = vector.children ? vector.removeChildren() : [vector];
        clips.forEach(function(mask) {
          var clipped = [];
          contours.forEach(function(path) {
            if (!path.getIntersections(mask).length) {
              if (mask.contains(path.firstSegment.point)) clipped.push(path);
              return;
            }
            // Clip the centerline as an open path and keep the closing curve.
            if (path.closed) {
              var first = path.firstSegment;
              path.closed = false;
              path.add(new paper.Segment(first.point, first.handleIn));
            }
            var part = path.intersect(mask);
            clipped = clipped.concat(part.children ? part.removeChildren() : part);
          });
          contours = clipped.filter(hasGeometry);
        });
        contours.forEach(function(path) { addPaths(path, index, false); });
      } else {
        addPaths(vector, index, false);
      }
    }

    function addPaths(item, index, filled) {
      if (item instanceof paper.Group || (!filled && item instanceof paper.CompoundPath)) {
        item.removeChildren().forEach(function(child) { addPaths(child, index, filled); });
      } else if (item instanceof paper.PathItem && hasGeometry(item)) {
        item.fillColor = filled ? palette[index] : null;
        item.strokeColor = filled ? null : palette[index];
        item.strokeCap = 'round';
        item.strokeJoin = 'round';
        item.opacity = 1;
        item.data = {color: index, fill: filled};
        layer.addChild(item);
        if (filled) fills.push(item);
      }
    }

    function visit(item, opacity, clips) {
      if (!item.visible || item.clipMask || !item.opacity) return;
      opacity *= item.opacity;
      if (item instanceof paper.Group) {
        var clipItem = item.clipped && item.children.find(function(child) {
          return child.clipMask;
        });
        var mask = clipItem && clipShape(clipItem);
        if (clipItem && !hasGeometry(mask)) return;
        var nextClips = mask ? clips.concat(mask) : clips;
        item.children.forEach(function(child) { visit(child, opacity, nextClips); });
      } else if (item instanceof paper.SymbolItem) {
        var instance = item.definition.item.clone(false);
        instance.transform(item.globalMatrix);
        visit(instance, opacity, clips);
      } else if (item instanceof paper.PathItem || item instanceof paper.Shape) {
        paintItem(item, item.fillColor, opacity, true, clips);
        paintItem(item, item.strokeColor, opacity, false, clips);
      } else {
        report.omitted = true;
      }
    }

    visit(root, 1, []);
    // Only the visible part of a covered fill should get batter. Subtract
    // the original shapes above each fill before advancing to the next one.
    for (var i = 0; i < fills.length; i++) {
      var current = fills[i];
      for (var j = i + 1; j < fills.length && !current.isEmpty(); j++) {
        if (!current.bounds.intersects(fills[j].bounds)) continue;
        var visible = current.subtract(fills[j]);
        visible.data = current.data;
        current.replaceWith(visible);
        current = visible;
      }
      if (!hasGeometry(current)) current.remove();
    }
  }

  return function importSvg(text) {
    // Ignore standalone XML declarations and accept common SVG doctypes, but
    // never parse a user-supplied DTD with entity declarations.
    text = text.replace(/<!DOCTYPE\s+svg[^\[>]*>/i, '');
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('Unsupported SVG doctype');
    var parsed = new Parser().parseFromString(text, 'image/svg+xml');
    if (!parsed.documentElement || parsed.documentElement.localName !== 'svg' ||
        parsed.getElementsByTagName('parsererror').length) {
      throw new Error('Invalid SVG');
    }
    var report = {omitted: false, items: []};
    var svg = sanitize(parsed, report);
    if (!svg) return report;
    var root;
    // Paper.js attaches the sanitized SVG briefly to measure its styles.
    // Restore the scope if its legacy importer throws on invalid geometry.
    var settings = paper.settings;
    var applyMatrix = settings.applyMatrix;
    var insertItems = settings.insertItems;
    var style = paper.project.currentStyle.clone();
    try {
      root = paper.project.importSVG(svg, {expandShapes: true, insert: false});
    } finally {
      var parent = svg.parentNode;
      if (parent && paper.document && parent.parentNode === paper.document.body) {
        parent.parentNode.removeChild(parent);
      }
      if (!root) {
        settings.applyMatrix = applyMatrix;
        settings.insertItems = insertItems;
        paper.project.currentStyle = style;
      }
    }
    if (!root) return report;

    var group = new paper.Group({insert: false});
    paintPaths(group, root, report);
    if (group.children.length) {
      paper.utils.fitScale(group, paper.view);
      group.position = paper.view.center;
      report.items = group.removeChildren();
      report.items.forEach(function(item) { item.strokeWidth = paper.strokeWidth; });
    }
    return report;
  };
};

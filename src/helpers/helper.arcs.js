"use strict";

// All coordinates and tolerances here are in machine millimeters.
var tolerance = 0.1;
var fullTurn = 2 * Math.PI;
var quarterTurn = Math.PI / 2;
var choose3 = [1, 3, 3, 1];
var choose6 = [1, 6, 15, 20, 15, 6, 1];

function difference(a, b) {
  return {x: a.x - b.x, y: a.y - b.y};
}

function midpoint(a, b) {
  return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y;
}

function cross(a, b) {
  return a.x * b.y - a.y * b.x;
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

function roundedPoint(point) {
  return {x: round(point.x), y: round(point.y)};
}

function split(points) {
  var a = midpoint(points[0], points[1]);
  var b = midpoint(points[1], points[2]);
  var c = midpoint(points[2], points[3]);
  var d = midpoint(a, b);
  var e = midpoint(b, c);
  var middle = midpoint(d, e);
  return [[points[0], a, d, middle], [middle, e, c, points[3]]];
}

function nearLine(points, start, end) {
  var chord = difference(end, start);
  var lengthSquared = dot(chord, chord);
  return points.every(function(point) {
    var offset = difference(point, start);
    var t = lengthSquared ? dot(offset, chord) / lengthSquared : 0;
    t = Math.max(0, Math.min(1, t));
    var dx = offset.x - t * chord.x;
    var dy = offset.y - t * chord.y;
    return dx * dx + dy * dy <= tolerance * tolerance;
  });
}

function arcGeometry(start, end, i, j, clockwise) {
  var center = {x: start.x + i, y: start.y + j};
  var a = difference(start, center);
  var b = difference(end, center);
  var sweep = Math.atan2(cross(a, b), dot(a, b));
  if (clockwise && sweep >= 0) sweep -= fullTurn;
  if (!clockwise && sweep <= 0) sweep += fullTurn;
  return {
    center: center,
    radius: Math.sqrt(dot(a, a)),
    angle: Math.atan2(a.y, a.x),
    sweep: sweep
  };
}

function pointAtAngle(arc, angle) {
  return {
    x: arc.center.x + arc.radius * Math.cos(angle),
    y: arc.center.y + arc.radius * Math.sin(angle)
  };
}

function insideWorkspace(arc, start, end, area) {
  function inside(point) {
    return point.x >= Math.min(area.x, area.l) &&
      point.x <= Math.max(area.x, area.l) &&
      point.y >= Math.min(area.y, area.t) &&
      point.y <= Math.max(area.y, area.t);
  }

  if (!inside(start) || !inside(end)) return false;
  if (!inside(pointAtAngle(arc, arc.angle + arc.sweep))) return false;
  var first = Math.min(arc.angle, arc.angle + arc.sweep);
  var last = Math.max(arc.angle, arc.angle + arc.sweep);
  for (var n = Math.ceil(first / quarterTurn); n * quarterTurn < last; n++) {
    if (!inside(pointAtAngle(arc, n * quarterTurn))) return false;
  }
  return true;
}

function fitsRadius(vectors, radius) {
  // The squared radius of a cubic is a degree-six Bernstein polynomial.
  // Its control coefficients bound the squared radius over the whole curve.
  var min = Math.pow(Math.max(0, radius - tolerance), 2);
  var max = Math.pow(radius + tolerance, 2);
  var coefficients = [0, 0, 0, 0, 0, 0, 0];
  vectors.forEach(function(a, i) {
    vectors.forEach(function(b, j) {
      coefficients[i + j] += choose3[i] * choose3[j] * dot(a, b);
    });
  });
  return coefficients.every(function(value, index) {
    var radiusSquared = value / choose6[index];
    return radiusSquared >= min && radiusSquared <= max;
  });
}

function fitArc(points, start, middle, end, area) {
  var u = difference(middle, start);
  var v = difference(end, start);
  var determinant = 2 * cross(u, v);
  if (Math.abs(determinant) < 0.000001) return null;

  var uu = dot(u, u);
  var vv = dot(v, v);
  var i = round((v.y * uu - u.y * vv) / determinant);
  var j = round((u.x * vv - v.x * uu) / determinant);
  var clockwise = determinant < 0;
  var arc = arcGeometry(start, end, i, j, clockwise);
  if (arc.radius < 0.01 || Math.abs(arc.sweep) > Math.PI) return null;

  var a = difference(start, arc.center);
  var b = difference(end, arc.center);
  if (Math.abs(Math.sqrt(dot(b, b)) - arc.radius) > 0.005) return null;

  // Keep the controls inside the intended sector. A small allowance covers
  // movement of the endpoints and center onto the G-code coordinate grid.
  var direction = clockwise ? -1 : 1;
  var edgeAllowance = 0.003 * arc.radius;
  var vectors = points.map(function(point) {
    return difference(point, arc.center);
  });
  var inSector = vectors.every(function(vector) {
    return direction * cross(a, vector) >= -edgeAllowance &&
      direction * cross(vector, b) >= -edgeAllowance;
  });

  if (inSector && fitsRadius(vectors, arc.radius) &&
      insideWorkspace(arc, start, end, area)) {
    return {end: end, i: i, j: j, clockwise: clockwise};
  }
  return null;
}

function approximate(points, area, addMove) {
  function visit(cubic, depth) {
    var start = roundedPoint(cubic[0]);
    var end = roundedPoint(cubic[3]);
    if (nearLine(cubic, start, end) || depth === 16) {
      if (start.x !== end.x || start.y !== end.y) addMove({end: end});
      return;
    }

    var halves = split(cubic);
    var arc = fitArc(cubic, start, halves[1][0], end, area);
    if (arc) {
      addMove(arc);
    } else {
      visit(halves[0], depth + 1);
      visit(halves[1], depth + 1);
    }
  }

  visit(points, 0);
}

function trace(start, end, i, j, clockwise, addPoint) {
  var arc = arcGeometry(start, end, i, j, clockwise);
  if (arc.radius && isFinite(arc.radius)) {
    var angle = Math.abs(arc.sweep);
    var count = Math.ceil(Math.max(angle * arc.radius, 6 * angle));
    for (var n = 1; n < count; n++) {
      addPoint(pointAtAngle(arc, arc.angle + n * arc.sweep / count));
    }
  }
  addPoint(end);
}

module.exports = {approximate: approximate, round: round, trace: trace};

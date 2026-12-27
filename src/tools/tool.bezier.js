"use strict";

module.exports = function(paper) {
  var tool = new paper.Tool();
  var draft;
  var anchor;

  tool.key = 'bezier';
  tool.name = 'tools.bezier';
  tool.label = 'tools.bezierlabel';

  function finish(closed) {
    if (!draft) return;
    var path = draft;
    draft = anchor = null;
    path.fullySelected = false;
    if (path.segments.length < 2 || !path.length) {
      path.remove();
      return;
    }
    path.closed = closed === true;
    paper.fileChanged();
  }

  tool.finishDrawing = finish;
  tool.onDeactivate = finish;

  tool.cancelDrawing = function() {
    if (draft) draft.remove();
    draft = anchor = null;
  };

  tool.onMouseDown = function(event) {
    if (event.event.button === 2) {
      finish();
      return;
    }
    if (event.event.button !== 0) return;

    if (!draft) {
      draft = new paper.Path({
        strokeColor: paper.pancakeShades[paper.pancakeCurrentShade],
        strokeWidth: paper.strokeWidth,
        strokeCap: 'round',
        miterLimit: 1,
        data: {color: paper.pancakeCurrentShade}
      });
    } else if (draft.segments.length > 1 &&
        event.point.getDistance(draft.firstSegment.point) * paper.view.zoom < 7) {
      finish(true);
      return;
    } else if (event.point.equals(draft.lastSegment.point)) {
      return;
    }

    anchor = draft.add(event.point);
    draft.fullySelected = true;
  };

  tool.onMouseDrag = function(event) {
    if (!anchor) return;
    var tangent = event.point.subtract(anchor.point);
    anchor.handleOut = tangent;
    anchor.handleIn = tangent.negate();
  };

  tool.onMouseUp = function() {
    anchor = null;
  };

  tool.onKeyDown = function(event) {
    if (event.key === 'enter') finish();
    if (event.key === 'escape') tool.cancelDrawing();
  };

  tool.undoSet = function(operation) {
    if (!draft) return true;
    if (operation === 'undo') {
      draft.lastSegment.remove();
      anchor = null;
      if (!draft.segments.length) tool.cancelDrawing();
      paper.view.update();
    }
    return false;
  };

  return tool;
};

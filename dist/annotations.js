export class AnnotationManager {
    constructor() {
        this.strokes = [];
        this.activeStroke = null;
    }
    startStroke(tool, color, size, startPoint) {
        this.activeStroke = {
            tool,
            color,
            size,
            points: [startPoint],
        };
    }
    addPoint(pt) {
        if (!this.activeStroke)
            return;
        const pts = this.activeStroke.points;
        if (this.activeStroke.tool === "arrow" || this.activeStroke.tool === "rect") {
            if (pts.length === 1) {
                pts.push(pt);
            }
            else {
                pts[1] = pt;
            }
            return;
        }
        const last = pts[pts.length - 1];
        const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
        if (dist > 0.0018) {
            pts.push(pt);
        }
    }
    endStroke() {
        if (!this.activeStroke)
            return;
        if (this.activeStroke.points.length >= 1) {
            this.strokes.push(this.activeStroke);
        }
        this.activeStroke = null;
    }
    undo() {
        if (this.strokes.length === 0)
            return false;
        this.strokes.pop();
        return true;
    }
    clear() {
        this.strokes = [];
        this.activeStroke = null;
    }
    count() {
        return this.strokes.length;
    }
    render(ctx, width, height) {
        const scale = height / 1080;
        for (const stroke of this.strokes) {
            this.drawStroke(ctx, stroke, width, height, scale);
        }
        if (this.activeStroke) {
            this.drawStroke(ctx, this.activeStroke, width, height, scale);
        }
    }
    drawStroke(ctx, stroke, width, height, scale) {
        if (stroke.points.length === 0)
            return;
        ctx.save();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = stroke.color;
        ctx.fillStyle = stroke.color;
        const lineWidth = Math.max(2, stroke.size * scale);
        if (stroke.tool === "highlighter") {
            ctx.globalAlpha = 0.38;
            ctx.lineWidth = lineWidth * 3.2;
            this.traceFreehand(ctx, stroke.points, width, height);
            ctx.stroke();
        }
        else if (stroke.tool === "pen") {
            ctx.globalAlpha = 0.96;
            ctx.lineWidth = lineWidth;
            ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
            ctx.shadowBlur = 4 * scale;
            this.traceFreehand(ctx, stroke.points, width, height);
            ctx.stroke();
        }
        else if (stroke.tool === "arrow" && stroke.points.length >= 2) {
            const p1 = stroke.points[0];
            const p2 = stroke.points[1];
            const x1 = p1.x * width;
            const y1 = p1.y * height;
            const x2 = p2.x * width;
            const y2 = p2.y * height;
            ctx.lineWidth = lineWidth * 1.15;
            ctx.shadowColor = "rgba(0, 0, 0, 0.4)";
            ctx.shadowBlur = 6 * scale;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
            const angle = Math.atan2(y2 - y1, x2 - x1);
            const headLen = Math.max(18 * scale, lineWidth * 3.6);
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
            ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
            ctx.closePath();
            ctx.fill();
        }
        else if (stroke.tool === "rect" && stroke.points.length >= 2) {
            const p1 = stroke.points[0];
            const p2 = stroke.points[1];
            const x = Math.min(p1.x, p2.x) * width;
            const y = Math.min(p1.y, p2.y) * height;
            const w = Math.abs(p2.x - p1.x) * width;
            const h = Math.abs(p2.y - p1.y) * height;
            ctx.lineWidth = lineWidth * 1.1;
            ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
            ctx.shadowBlur = 6 * scale;
            ctx.strokeRect(x, y, w, h);
        }
        ctx.restore();
    }
    traceFreehand(ctx, points, width, height) {
        ctx.beginPath();
        const first = points[0];
        ctx.moveTo(first.x * width, first.y * height);
        if (points.length === 1) {
            ctx.lineTo(first.x * width + 0.5, first.y * height + 0.5);
            return;
        }
        for (let i = 1; i < points.length - 1; i++) {
            const curr = points[i];
            const next = points[i + 1];
            const midX = ((curr.x + next.x) / 2) * width;
            const midY = ((curr.y + next.y) / 2) * height;
            ctx.quadraticCurveTo(curr.x * width, curr.y * height, midX, midY);
        }
        const last = points[points.length - 1];
        ctx.lineTo(last.x * width, last.y * height);
    }
}

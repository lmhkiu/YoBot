const CHUNK_HEIGHT = 512;
const RAIL_CHUNK_HEIGHT = 256;
const RAIL_PADDING = 64;
const DECK_SCALE = 0.5;
const RAIL_SCALE = 1.5;
const DECK_WIDTH = 512;
const DECK_HEIGHT = 256;
const DECK_STEP_X = DECK_WIDTH - 1;
const DECK_STEP_Y = DECK_HEIGHT - 1;
const BERRY_SPACING = 96;
const BERRY_DIAMETER = 20;
const BERRY_OFFSET = 29;
export const BLUEBERRY_FRAME = [0, 260, 80, 80];

function railSpans(edges) {
    const spans = edges.map(({ start, end }) => {
        const dy = end.y - start.y;
        // The inside of a vertical wall is cut away, except at its rounded start cap.
        const startCap = start.y === 0 || end.y === 0;
        const leftPad = startCap || dy >= 0 ? RAIL_PADDING : 4;
        const rightPad = startCap || dy <= 0 ? RAIL_PADDING : 4;
        return { left: Math.min(start.x, end.x) - leftPad, right: Math.max(start.x, end.x) + rightPad };
    }).sort((a, b) => a.left - b.left);
    const merged = [];
    for (const span of spans) {
        const last = merged.at(-1);
        if (last && span.left <= last.right) last.right = Math.max(last.right, span.right);
        else merged.push(span);
    }
    return merged;
}

export function bakeMoonDeck(scene, boundary, atlas, height, bumpers) {
    const path = new Path2D();
    path.moveTo(boundary[0].x, boundary[0].y);
    const edges = [];
    const berries = [];
    let nextBerry = BERRY_SPACING / 2;
    for (let index = 1; index < boundary.length; index++) {
        const start = boundary[index - 1];
        const end = boundary[index];
        path.lineTo(end.x, end.y);
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        edges.push({ start, end });
        while (nextBerry < length) {
            const x = start.x + (dx * nextBerry - dy * BERRY_OFFSET) / length;
            const y = start.y + (dy * nextBerry + dx * BERRY_OFFSET) / length;
            if (!bumpers.some(bumper => Math.hypot(x - bumper.x, y - bumper.y) < bumper.radius + BERRY_DIAMETER)) {
                berries.push({ x, y });
            }
            nextBerry += BERRY_SPACING;
        }
        nextBerry -= length;
    }
    const outline = new Path2D(path);
    outline.closePath();
    const chunks = [];
    const edgesNear = (top, bottom) => edges.filter(({ start, end }) =>
        Math.max(start.y, end.y) >= top - RAIL_PADDING && Math.min(start.y, end.y) <= bottom + RAIL_PADDING);
    const addChunk = (kind, scale, left, right, top, bottom, draw) => {
        const leftPixel = Math.floor(left * scale);
        left = leftPixel / scale;
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(right * scale) - leftPixel;
        canvas.height = Math.round((bottom - top) * scale);
        const context = canvas.getContext('2d');
        context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
        draw(context, left);
        const key = `moon-${kind}-${chunks.length}`;
        scene.textures.addCanvas(key, canvas);
        const image = scene.add.image(left, top, key).setOrigin(0).setScale(1 / scale);
        chunks.push({ key, image, top, bottom });
    };

    for (let top = 0; top < height; top += CHUNK_HEIGHT) {
        const bottom = Math.min(top + CHUNK_HEIGHT + 1 / DECK_SCALE, height);
        const nearbyEdges = edgesNear(top, bottom);
        const left = Math.min(...nearbyEdges.map(({ start, end }) => Math.min(start.x, end.x)));
        const right = Math.max(...nearbyEdges.map(({ start, end }) => Math.max(start.x, end.x)));
        addChunk('deck', DECK_SCALE, left - 2, right + 2, top, bottom, (context, chunkLeft) => {
            context.clip(outline);
            for (let row = Math.max(0, Math.floor((top - 1) / DECK_STEP_Y)); row * DECK_STEP_Y < bottom; row++) {
                for (let column = Math.max(0, Math.floor((chunkLeft - 1) / DECK_STEP_X)); column * DECK_STEP_X < right + 2; column++) {
                    const flipX = column % 2;
                    const flipY = row % 2;
                    context.save();
                    context.translate(column * DECK_STEP_X + flipX * DECK_WIDTH, row * DECK_STEP_Y + flipY * DECK_HEIGHT);
                    context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
                    context.drawImage(atlas, 0, 0, DECK_WIDTH, DECK_HEIGHT, 0, 0, DECK_WIDTH, DECK_HEIGHT);
                    context.restore();
                }
            }
        });
    }

    for (let top = -RAIL_PADDING; top < height + RAIL_PADDING; top += RAIL_CHUNK_HEIGHT) {
        // Keep one overlapping texel at each join for fractional camera zoom.
        const bottom = Math.min(top + RAIL_CHUNK_HEIGHT + 1 / RAIL_SCALE, height + RAIL_PADDING);
        for (const { left, right } of railSpans(edgesNear(top, bottom))) {
            addChunk('rail', RAIL_SCALE, left, right, top, bottom, context => {
                context.lineJoin = 'round';
                context.lineCap = 'round';
                context.save();
                context.translate(7, 8);
                context.lineWidth = 110;
                context.strokeStyle = 'rgba(28, 15, 54, 0.5)';
                context.stroke(path);
                context.restore();
                for (const [width, color] of [[110, '#654f84'], [104, '#e5c9ee'], [94, '#f2e5f7'], [30, '#d8b7e1']]) {
                    context.lineWidth = width;
                    context.strokeStyle = color;
                    context.stroke(path);
                }
                context.globalCompositeOperation = 'destination-out';
                context.fill(outline);
                context.globalCompositeOperation = 'source-over';
                // Let the high-resolution wall define the visible edge over the lower-resolution floor.
                context.lineWidth = 4;
                context.stroke(path);
                const halfBerry = BERRY_DIAMETER / 2;
                context.imageSmoothingQuality = 'high';
                for (const { x, y } of berries) {
                    if (y + halfBerry < top || y - halfBerry > bottom || x + halfBerry < left || x - halfBerry > right) continue;
                    context.drawImage(atlas, ...BLUEBERRY_FRAME, x - halfBerry, y - halfBerry, BERRY_DIAMETER, BERRY_DIAMETER);
                }
            });
        }
    }
    scene.events.once('shutdown', () => {
        for (const { key } of chunks) scene.textures.remove(key);
    });
    return chunks;
}

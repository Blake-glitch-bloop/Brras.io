class Maze {
    constructor(gameManager, type) {
        this.type = type;
    }
    generate() {
    // Spawn maze
        for (let o of entities.values()) {
            if (o.type === "wall") o.destroy();
        }
        let mazeGenerator = new global.mazeGenerator.MazeGenerator(this.type);
        let { squares, width, height } = mazeGenerator.placeMinimal();
        const room = global.gameManager.room;
        const bases = Config.mode === "tdm"
            ? Array.from({ length: Config.teams }, (_, i) => room.spawnable[-i - 1] ?? []).flat()
            : [];
        squares.forEach(element => {
            const x = (element.x + element.size / 2) * room.width / width - room.width / 2;
            const y = (element.y + element.size / 2) * room.height / height - room.height / 2;
            const halfSize = room.width / width * element.size / 2;
            // Maze cells and team tiles use different grids. Exclude even partial overlaps.
            if (bases.some(tile => Math.abs(tile.loc.x - x) < halfSize + room.tileWidth / 2
                && Math.abs(tile.loc.y - y) < halfSize + room.tileHeight / 2)) return;
            let wall = new Entity({ x, y });
            wall.define("wall");
            wall.SIZE = halfSize / lazyRealSizes[4] * Math.SQRT2 - 2;
            wall.protect();
            wall.life();
            makeHitbox(wall);
            walls.push(wall);
            wall.on("dead", () => {
                util.remove(walls, walls.indexOf(wall));
            });
            if ((Config.seasonal_events && new Date().getMonth() === 9) || Config.force_spooky_theme) {
                let eyeSize = 12 * (Math.random() + 0.45);
                let spookyEye = new Entity({ x: wall.x + (wall.size - eyeSize * 2) * Math.random() - wall.size / 2, y: wall.y + (wall.size - eyeSize * 2) * Math.random() - wall.size / 2 });
                spookyEye.define("hwEye");
                setTimeout(() => {
                    spookyEye.define({FACING_TYPE: ["manual", {angle: ran.randomAngle()}]});
                }, 1000);
                spookyEye.SIZE = eyeSize;
                spookyEye.minimapColor = "white";
            }
        });
    }
    redefine(type) {
        this.type = type;
    }
}

module.exports = { Maze };

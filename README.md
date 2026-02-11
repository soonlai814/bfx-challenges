# P2P Distributed Exchange on Grenache

A simplified peer-to-peer distributed exchange built with [Grenache](https://github.com/bitfinexcom/grenache), featuring:

- **Distributed orderbook** — each node maintains its own copy
- **P2P order distribution** — orders broadcast via Pub/Sub + RPC for guaranteed delivery
- **Automatic order matching** — price-time priority matching engine
- **Conflict resolution** — deterministic tie-breaking to avoid race conditions

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Start Grape DHT (2 terminals)
grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'
grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'

# 3. Start exchange nodes (wait 5 seconds between each)
node client.js  # Terminal 3
node client.js  # Terminal 4 (after 5 seconds)
node client.js  # Terminal 5 (after 5 seconds)

# 4. Submit orders on any node
> buy 10 100
> sell 5 100
> book
```

See [detailed setup](#prerequisites) below if you encounter issues.

## Architecture

Each exchange node runs four Grenache services simultaneously:

1. **RPC Server** (`exchange` service) — handles sync requests and confirmations
2. **RPC Client** — sends requests to peer nodes
3. **Publisher** (`exchange_feed` service) — broadcasts new orders and trades
4. **Subscriber** — receives orders and trades from other nodes

```
┌─────────────────────────────────────────────┐
│           Exchange Node (Process)           │
├─────────────────────────────────────────────┤
│  ┌──────────────┐      ┌──────────────┐    │
│  │  RPC Server  │      │  Publisher   │    │
│  │ (announces)  │      │ (announces)  │    │
│  └──────────────┘      └──────────────┘    │
│         ▲                      │            │
│         │                      ▼            │
│         │              ┌──────────────┐    │
│  ┌──────────────┐      │  Subscriber  │    │
│  │  RPC Client  │      │  (receives)  │    │
│  └──────────────┘      └──────────────┘    │
│         │                      │            │
│         └──────────┬───────────┘            │
│                    ▼                        │
│           ┌─────────────────┐               │
│           │   Orderbook     │               │
│           │  (bids + asks)  │               │
│           └─────────────────┘               │
└─────────────────────────────────────────────┘
              │              ▲
              │              │
         DHT (Grape nodes)
              │              │
         (other exchange nodes...)
```

## Prerequisites

### 1. Ensure Node.js 16+ is active

If using nvm:
```bash
nvm use 20  # or your preferred Node version >= 16
```

### 2. Install Grenache Grape globally

```bash
npm i -g grenache-grape
```

### 3. Start two Grape DHT nodes

In separate terminals:

**Important**: If using nvm, run `nvm use 20` in each terminal first, or use the full path to grape.

```bash
# Terminal 1: First grape node
grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'

# Or if grape is not in PATH:
~/.nvm/versions/node/v20.19.0/bin/grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'
```

```bash
# Terminal 2: Second grape node
grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'

# Or if grape is not in PATH:
~/.nvm/versions/node/v20.19.0/bin/grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'
```

**Tip**: To avoid typing the full path, add this to your `~/.zshrc` or `~/.bashrc`:
```bash
export PATH="$HOME/.nvm/versions/node/v20.19.0/bin:$PATH"
```

These Grape nodes form the DHT backbone that exchange nodes use for service discovery.

## Installation

```bash
npm install
```

## Usage

### Start exchange nodes

In separate terminals, start multiple exchange nodes:

**Important**: Wait a few seconds between starting each node to allow DHT propagation.

```bash
# Terminal 3: First exchange node
node client.js

# Wait 3-5 seconds, then:

# Terminal 4: Second exchange node
node client.js

# Wait 3-5 seconds, then:

# Terminal 5: Third exchange node (optional)
node client.js
```

Nodes will automatically discover each other via the DHT and sync their orderbooks.

**Troubleshooting**: If nodes don't see each other's orders:
- Ensure both Grape nodes are running (`lsof -i :30001 -i :40001`)
- Wait at least 5 seconds after starting each exchange node before submitting orders
- Check that you see "Exchange node ready!" message on each node

### Submit orders

Once a node is ready (shows `✨ Ready to accept commands!`), you can submit orders:

```
> buy 10 100.5
✅ Order submitted: BUY 10 @ 100.5
📝 Remaining: 10 added to orderbook

> sell 5 100.0
✅ Order submitted: SELL 5 @ 100.0
💰 Matched 1 trade(s)!
📝 Remaining: 0 added to orderbook
```

### View orderbook

```
> book
╔════════════════════════════╗
║        ORDERBOOK          ║
╠════════════════════════════╣
║ ASKS (Sell Orders)        ║
  101.00 x 5.0000
  102.50 x 10.0000
║                           ║
║ BIDS (Buy Orders)         ║
  100.50 x 5.0000
  99.00 x 20.0000
╚════════════════════════════╝
```

### Commands

| Command | Description | Example |
|---------|-------------|---------|
| `buy <amount> <price>` | Submit a buy order | `buy 10 100.5` |
| `sell <amount> <price>` | Submit a sell order | `sell 5 101.0` |
| `book` | Display current orderbook | `book` |
| `help` | Show help | `help` |
| `exit` | Shutdown node | `exit` |

## How It Works

### Order Flow

1. **Submission**: User submits order on their local node
2. **Local matching**: Node attempts to match against local orderbook
3. **Broadcasting**: Order is broadcast to all peers via:
   - **Pub/Sub** (`exchange_feed`) for fast dissemination
   - **RPC `peer.map()`** to all registered peers for guaranteed delivery
4. **Peer processing**: Each peer receives order, adds to local book, attempts matching
5. **Trade creation**: If a match occurs, the node with the smallest `nodeId` creates a `Trade`
6. **Trade broadcast**: Trade is broadcast to all peers via both Pub/Sub and RPC
7. **Trade application**: All peers apply the trade (remove matched amounts from their books)

**Why Hybrid Approach?**
- Pub/Sub is fast but subscribers may only connect to one publisher
- RPC `map()` fans out to ALL registered peers, ensuring no node is missed
- Together they provide both speed and reliability

### Race Condition Handling

**Problem**: Two nodes might simultaneously try to match the same order against overlapping counterparts.

**Solution**: Deterministic matching ownership
- Each order and trade has a unique UUID
- When a potential match is detected, only the node with the **lexicographically smallest `nodeId`** among:
  - The incoming order's originating node
  - The resting order's originating node
  - The current node
  ...will create the trade.
- Other nodes wait for the trade message to arrive via Pub/Sub
- All nodes deduplicate by order ID and trade ID to prevent double-processing

### Synchronization

When a new node joins:
1. Waits 2 seconds for DHT propagation
2. Sends RPC `sync_request` to any existing peer
3. Loads the returned orderbook snapshot
4. Begins normal operation

## Project Structure

```
bfx-challenges/
├── client.js              # Entry point, interactive CLI
├── test-simple.js         # Automated 2-node sync test
├── test-multi-node.js     # Automated 3-node integration test
├── package.json
├── src/
│   ├── order.js           # Order model with UUID, serialization
│   ├── orderbook.js       # Orderbook + matching engine
│   └── exchange-node.js   # Grenache networking (RPC + Pub/Sub)
└── README.md
```

## Limitations & Known Issues

### 1. **Network Partitions**
- **Issue**: If the DHT splits, nodes in different partitions will have divergent orderbooks
- **Solution**: Implement a conflict resolution algorithm (e.g., vector clocks, CRDTs) or periodic full-sync reconciliation

### 2. **No Persistence**
- **Issue**: Orderbook is in-memory only; crashes lose all state
- **Solution**: Add a persistent event log (e.g., SQLite, file-based append log) and replay on startup

### 3. **Clock Drift**
- **Issue**: Deterministic tie-breaking relies on timestamps; unsynchronized clocks can cause inconsistent ordering
- **Solution**: Use logical clocks (Lamport timestamps) or hybrid logical clocks instead of `Date.now()`

### 4. **No Authentication/Authorization**
- **Issue**: Any node can submit orders and trades; no identity verification
- **Solution**: Implement signing (e.g., HMAC, JWT) with node keys and verify signatures on all messages

### 5. **Race Condition Residuals**
- **Issue**: Even with deterministic ownership, edge cases like simultaneous node crashes or very tight timing can cause inconsistencies
- **Solution**: Implement two-phase commit or consensus protocol (e.g., Raft, Paxos) for trade finalization

### 6. **Scalability**
- **Issue**: Pub/Sub broadcasts to all nodes; with 1000s of nodes, message volume becomes prohibitive
- **Solution**: Use sharding (partition orderbook by symbol or price range) or gossip protocols to limit broadcast scope

### 7. **No Cancellation**
- **Issue**: Orders cannot be cancelled once submitted
- **Solution**: Add a `cancel_order` RPC action and broadcast cancellations via Pub/Sub

### 8. **No Multi-Asset Support**
- **Issue**: Only one trading pair (implicit); can't specify asset symbols
- **Solution**: Add `symbol` field to orders (e.g., `BTC_USD`) and maintain separate orderbooks per symbol

### 9. **DHT Dependency**
- **Issue**: Relies on Grape nodes being available; if both Grapes crash, the network is inoperable
- **Solution**: Run 3+ Grape nodes with proper redundancy and health monitoring

## Testing

### Automated Tests

Two test scripts are provided:

**Simple 2-node test** (verifies sync and matching):
```bash
node test-simple.js
```

This will:
- Start 2 exchange nodes
- Submit orders from each node
- Verify orderbooks stay synchronized
- Test trade execution across nodes

**Multi-node integration test** (3 nodes with automated scenarios):
```bash
node test-multi-node.js
```

This spawns 3 nodes and runs automated test scenarios including non-matching orders, full matches, and partial fills.

### Manual Test Scenario

1. **Start infrastructure**:
   ```bash
   # Terminal 1 (ensure nvm use 20 or use full path)
   grape --dp 20001 --aph 30001 --bn '127.0.0.1:20002'
   
   # Terminal 2 (ensure nvm use 20 or use full path)
   grape --dp 20002 --aph 40001 --bn '127.0.0.1:20001'
   ```

2. **Start 3 exchange nodes** (terminals 3, 4, 5):
   ```bash
   node client.js
   ```

3. **Test non-matching orders**:
   - Node A: `buy 10 99.0`
   - Node B: `sell 10 101.0`
   - Verify: Both orders appear on all nodes' orderbooks (`book` command)

4. **Test full match**:
   - Node A: `sell 10 100.0`
   - Node B: `buy 10 100.0`
   - Verify: Trade executes on both nodes, orders removed from all books

5. **Test partial match**:
   - Node A: `sell 20 100.0`
   - Node B: `buy 10 100.0`
   - Verify: Trade for 10, remainder of 10 stays in orderbook on all nodes

6. **Test price-time priority**:
   - Node A: `buy 5 100.0`
   - Node B: `buy 5 100.0` (same price, later timestamp)
   - Node C: `sell 5 100.0`
   - Verify: Node A's order matches first (earlier timestamp)

## Future Improvements

Given more time, the following enhancements would be implemented:

1. **Persistent event log** — store all orders and trades on disk, replay on restart
2. **Logical clocks** — replace `Date.now()` with Lamport timestamps for deterministic ordering
3. **Order cancellation** — add RPC action and broadcast mechanism
4. **Multi-asset support** — symbol field + multiple orderbooks
5. **Trade confirmation protocol** — two-phase commit to ensure all nodes agree on trades
6. **Metrics & monitoring** — track message rates, latency, orderbook depth
7. **Graceful shutdown** — flush pending messages before exiting
8. **Unit tests** — Jest tests for Order, Orderbook, matching logic
9. **Integration tests** — Automated multi-node scenarios
10. **UI dashboard** — Simple web UI to visualize orderbook and trades across nodes

## License

ISC

## Implementation Notes

**Key Decisions**:
1. **WebSocket transport** over HTTP for lower overhead and Pub/Sub support
2. **Hybrid broadcasting** (Pub/Sub + RPC) to ensure message delivery to all peers
3. **Deterministic conflict resolution** using lexicographic nodeId comparison to avoid distributed locking
4. **No persistence** to stay within time constraints (documented as limitation)
5. **Price-time priority** matching with timestamp-based ordering

**Trade-offs**:
- Chose reliability over absolute performance (RPC broadcast adds latency)
- Accepted clock drift risk vs complexity of logical clocks
- In-memory state for simplicity vs persistence for production-readiness

## Credits

Built for the Bitfinex coding challenge using:
- [Grenache](https://github.com/bitfinexcom/grenache) — P2P microservices framework
- [grenache-nodejs-ws](https://github.com/bitfinexcom/grenache-nodejs-ws) — WebSocket transport
- [grenache-nodejs-link](https://github.com/bitfinexcom/grenache-nodejs-link) — DHT link

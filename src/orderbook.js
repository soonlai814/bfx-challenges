'use strict'

const { v4: uuidv4 } = require('uuid')
const Order = require('./order')

/**
 * Trade represents a matched execution between buy and sell orders
 */
class Trade {
  constructor({ tradeId, buyOrderId, sellOrderId, price, amount, timestamp, nodeId }) {
    this.tradeId = tradeId || uuidv4()
    this.buyOrderId = buyOrderId
    this.sellOrderId = sellOrderId
    this.price = price
    this.amount = amount
    this.timestamp = timestamp || Date.now()
    this.nodeId = nodeId // node that created the trade
  }

  toJSON() {
    return {
      tradeId: this.tradeId,
      buyOrderId: this.buyOrderId,
      sellOrderId: this.sellOrderId,
      price: this.price,
      amount: this.amount,
      timestamp: this.timestamp,
      nodeId: this.nodeId
    }
  }

  static fromJSON(json) {
    return new Trade(json)
  }
}

/**
 * Orderbook manages buy and sell orders with price-time priority matching
 */
class Orderbook {
  constructor(nodeId) {
    this.nodeId = nodeId
    this.bids = [] // buy orders, sorted descending by price
    this.asks = [] // sell orders, sorted ascending by price
    this.processedOrderIds = new Set()
    this.processedTradeIds = new Set()
  }

  /**
   * Add an order to the orderbook and attempt matching
   * Returns { trades: Trade[], remainingOrder: Order|null }
   */
  addOrder(order) {
    // Deduplicate
    if (this.processedOrderIds.has(order.id)) {
      return { trades: [], remainingOrder: null }
    }
    this.processedOrderIds.add(order.id)

    // Attempt matching before adding to book
    const { trades, remainingOrder } = this.matchOrder(order)

    // Add remaining order to the book if any amount left
    if (remainingOrder && remainingOrder.amount > 0) {
      if (remainingOrder.side === 'buy') {
        this._insertBid(remainingOrder)
      } else {
        this._insertAsk(remainingOrder)
      }
    }

    return { trades, remainingOrder }
  }

  /**
   * Match an incoming order against the orderbook
   * Returns { trades: Trade[], remainingOrder: Order|null }
   */
  matchOrder(incomingOrder) {
    const trades = []
    let remaining = incomingOrder

    if (incomingOrder.side === 'buy') {
      // Match buy order against asks (ascending price)
      while (remaining.amount > 0 && this.asks.length > 0) {
        const bestAsk = this.asks[0]
        
        // Check if price matches
        if (remaining.price < bestAsk.price) {
          break // No match possible
        }

        // Check if this node should create the trade (deterministic ownership)
        if (!this._shouldCreateTrade(remaining, bestAsk)) {
          break // Another node will create this trade
        }

        // Execute the match
        const matchAmount = Math.min(remaining.amount, bestAsk.amount)
        const trade = new Trade({
          buyOrderId: remaining.id,
          sellOrderId: bestAsk.id,
          price: bestAsk.price, // Trade at the resting order's price
          amount: matchAmount,
          nodeId: this.nodeId
        })
        trades.push(trade)

        // Update remaining order
        remaining = remaining.withAmount(remaining.amount - matchAmount)

        // Update or remove the best ask
        if (bestAsk.amount === matchAmount) {
          this.asks.shift()
        } else {
          this.asks[0] = bestAsk.withAmount(bestAsk.amount - matchAmount)
        }
      }
    } else {
      // Match sell order against bids (descending price)
      while (remaining.amount > 0 && this.bids.length > 0) {
        const bestBid = this.bids[0]
        
        // Check if price matches
        if (remaining.price > bestBid.price) {
          break // No match possible
        }

        // Check if this node should create the trade (deterministic ownership)
        if (!this._shouldCreateTrade(remaining, bestBid)) {
          break // Another node will create this trade
        }

        // Execute the match
        const matchAmount = Math.min(remaining.amount, bestBid.amount)
        const trade = new Trade({
          buyOrderId: bestBid.id,
          sellOrderId: remaining.id,
          price: bestBid.price, // Trade at the resting order's price
          amount: matchAmount,
          nodeId: this.nodeId
        })
        trades.push(trade)

        // Update remaining order
        remaining = remaining.withAmount(remaining.amount - matchAmount)

        // Update or remove the best bid
        if (bestBid.amount === matchAmount) {
          this.bids.shift()
        } else {
          this.bids[0] = bestBid.withAmount(bestBid.amount - matchAmount)
        }
      }
    }

    return {
      trades,
      remainingOrder: remaining.amount > 0 ? remaining : null
    }
  }

  /**
   * Deterministic decision: should this node create the trade?
   * Only the node with the lexicographically smallest nodeId among:
   * - the incoming order's node
   * - the resting order's node
   * - this node
   * should create the trade, to avoid race conditions
   */
  _shouldCreateTrade(incomingOrder, restingOrder) {
    const nodeIds = [incomingOrder.nodeId, restingOrder.nodeId, this.nodeId].sort()
    return nodeIds[0] === this.nodeId
  }

  /**
   * Process a trade created by another node
   * Removes the matched amounts from the orderbook
   */
  applyTrade(trade) {
    // Deduplicate
    if (this.processedTradeIds.has(trade.tradeId)) {
      return false
    }
    this.processedTradeIds.add(trade.tradeId)

    // Remove or reduce orders involved in the trade
    this._reduceOrder(trade.buyOrderId, trade.amount, 'buy')
    this._reduceOrder(trade.sellOrderId, trade.amount, 'sell')

    return true
  }

  /**
   * Reduce an order's amount or remove it
   */
  _reduceOrder(orderId, amount, side) {
    const list = side === 'buy' ? this.bids : this.asks
    const index = list.findIndex(o => o.id === orderId)
    
    if (index !== -1) {
      const order = list[index]
      if (order.amount <= amount) {
        // Fully filled, remove
        list.splice(index, 1)
      } else {
        // Partially filled, update amount
        list[index] = order.withAmount(order.amount - amount)
      }
    }
  }

  /**
   * Remove an order by ID
   */
  removeOrder(orderId) {
    let removed = false
    
    let index = this.bids.findIndex(o => o.id === orderId)
    if (index !== -1) {
      this.bids.splice(index, 1)
      removed = true
    }
    
    index = this.asks.findIndex(o => o.id === orderId)
    if (index !== -1) {
      this.asks.splice(index, 1)
      removed = true
    }
    
    return removed
  }

  /**
   * Insert a buy order maintaining descending price order
   */
  _insertBid(order) {
    let i = 0
    while (i < this.bids.length && this.bids[i].compare(order) > 0) {
      i++
    }
    this.bids.splice(i, 0, order)
  }

  /**
   * Insert a sell order maintaining ascending price order
   */
  _insertAsk(order) {
    let i = 0
    while (i < this.asks.length && this.asks[i].compare(order) < 0) {
      i++
    }
    this.asks.splice(i, 0, order)
  }

  /**
   * Get a snapshot of the current orderbook state
   */
  getSnapshot() {
    return {
      bids: this.bids.map(o => o.toJSON()),
      asks: this.asks.map(o => o.toJSON())
    }
  }

  /**
   * Load orderbook from a snapshot
   */
  loadSnapshot(snapshot) {
    this.bids = snapshot.bids.map(o => Order.fromJSON(o))
    this.asks = snapshot.asks.map(o => Order.fromJSON(o))
    
    // Mark all orders as processed
    this.bids.forEach(o => this.processedOrderIds.add(o.id))
    this.asks.forEach(o => this.processedOrderIds.add(o.id))
  }

  /**
   * Get formatted orderbook display
   */
  toString() {
    const formatOrders = (orders) => {
      return orders.slice(0, 5).map(o => 
        `  ${o.price.toFixed(2)} x ${o.amount.toFixed(4)}`
      ).join('\n')
    }

    return `
╔════════════════════════════╗
║        ORDERBOOK          ║
╠════════════════════════════╣
║ ASKS (Sell Orders)        ║
${formatOrders([...this.asks].reverse()) || '  (empty)'}
║                           ║
║ BIDS (Buy Orders)         ║
${formatOrders(this.bids) || '  (empty)'}
╚════════════════════════════╝`
  }
}

module.exports = { Orderbook, Trade }

'use strict'

const { v4: uuidv4 } = require('uuid')

/**
 * Order represents a buy or sell order in the exchange
 */
class Order {
  constructor({ id, side, price, amount, nodeId, timestamp, status = 'open' }) {
    this.id = id || uuidv4()
    this.side = side // 'buy' or 'sell'
    this.price = price
    this.amount = amount
    this.nodeId = nodeId
    this.timestamp = timestamp || Date.now()
    this.status = status // 'open', 'partial', 'filled', 'cancelled'
  }

  /**
   * Serialize order to JSON
   */
  toJSON() {
    return {
      id: this.id,
      side: this.side,
      price: this.price,
      amount: this.amount,
      nodeId: this.nodeId,
      timestamp: this.timestamp,
      status: this.status
    }
  }

  /**
   * Deserialize order from JSON
   */
  static fromJSON(json) {
    return new Order(json)
  }

  /**
   * Deterministic comparison for order priority
   * Orders with same price are sorted by timestamp, then nodeId (lexicographic)
   * Returns: -1 if this < other, 0 if equal, 1 if this > other
   */
  compare(other) {
    if (this.price !== other.price) {
      return this.price - other.price
    }
    if (this.timestamp !== other.timestamp) {
      return this.timestamp - other.timestamp
    }
    return this.nodeId.localeCompare(other.nodeId)
  }

  /**
   * Create a copy of the order with updated amount
   */
  withAmount(amount) {
    return new Order({
      id: this.id,
      side: this.side,
      price: this.price,
      amount: amount,
      nodeId: this.nodeId,
      timestamp: this.timestamp,
      status: amount === 0 ? 'filled' : (amount < this.amount ? 'partial' : this.status)
    })
  }
}

module.exports = Order

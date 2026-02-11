'use strict'

const { v4: uuidv4 } = require('uuid')
const { PeerRPCServer, PeerRPCClient, PeerPub, PeerSub } = require('grenache-nodejs-ws')
const Link = require('grenache-nodejs-link')
const Order = require('./order')
const { Orderbook, Trade } = require('./orderbook')

/**
 * ExchangeNode represents a P2P exchange node with its own orderbook
 */
class ExchangeNode {
  constructor(grapeUrl = 'http://127.0.0.1:30001') {
    this.nodeId = uuidv4()
    this.grapeUrl = grapeUrl
    this.orderbook = new Orderbook(this.nodeId)
    
    // Grenache components
    this.link = null
    this.rpcServer = null
    this.rpcClient = null
    this.pub = null
    this.sub = null
    
    // State
    this.rpcPort = null
    this.pubPort = null
    this.isReady = false
    
    // Event handlers
    this.onTradeCallback = null
    this.onOrderCallback = null
  }

  /**
   * Start the exchange node
   */
  async start() {
    console.log(`[${this.nodeId.slice(0, 8)}] Starting exchange node...`)
    
    // Suppress uncaught WebSocket errors from PeerSub (happens when no publisher available yet)
    process.on('uncaughtException', (err) => {
      if (err.code === 'ECONNREFUSED' && err.syscall === 'connect') {
        // Silently ignore - expected when no other nodes are publishing yet
        return
      }
      // Re-throw other errors
      throw err
    })
    
    // Initialize link
    this.link = new Link({ grape: this.grapeUrl })
    this.link.start()

    // Start RPC Server
    await this._startRPCServer()
    
    // Start Publisher
    await this._startPublisher()
    
    // Start Subscriber
    await this._startSubscriber()
    
    // Start RPC Client
    this._startRPCClient()
    
    // Wait for DHT propagation, then sync
    setTimeout(() => {
      this._syncWithPeers()
      this.isReady = true
      console.log(`[${this.nodeId.slice(0, 8)}] Exchange node ready!`)
    }, 2000)
  }

  /**
   * Initialize and start RPC server
   */
  _startRPCServer() {
    return new Promise((resolve) => {
      this.rpcServer = new PeerRPCServer(this.link, {})
      this.rpcServer.init()
      
      const service = this.rpcServer.transport('server')
      this.rpcPort = 1024 + Math.floor(Math.random() * 10000)
      service.listen(this.rpcPort)
      
      // Announce service
      setInterval(() => {
        this.link.announce('exchange', service.port, {})
      }, 1000)
      
      // Handle requests
      service.on('request', (rid, key, payload, handler) => {
        this._handleRPCRequest(payload, handler)
      })
      
      console.log(`[${this.nodeId.slice(0, 8)}] RPC Server listening on port ${this.rpcPort}`)
      resolve()
    })
  }

  /**
   * Handle incoming RPC requests
   */
  _handleRPCRequest(payload, handler) {
    try {
      const { action } = payload

      switch (action) {
        case 'new_order': {
          const order = Order.fromJSON(payload.order)
          
          // Skip our own orders
          if (order.nodeId === this.nodeId) {
            handler.reply(null, { success: true, skipped: true })
            return
          }
          
          const result = this.orderbook.addOrder(order)
          
          // Notify
          if (this.onOrderCallback) {
            this.onOrderCallback(order, result)
          }
          
          // If we created trades, broadcast them (but don't broadcast via RPC again to avoid loops)
          if (result.trades.length > 0) {
            result.trades.forEach(trade => this._broadcastTrade(trade))
          }
          
          handler.reply(null, { success: true, trades: result.trades.length })
          break
        }
        
        case 'trade_confirm': {
          const trade = Trade.fromJSON(payload.trade)
          
          // Skip our own trades
          if (trade.nodeId === this.nodeId) {
            handler.reply(null, { success: true, skipped: true })
            return
          }
          
          const applied = this.orderbook.applyTrade(trade)
          
          // Notify
          if (applied && this.onTradeCallback) {
            this.onTradeCallback(trade)
          }
          
          handler.reply(null, { success: applied })
          break
        }
        
        case 'sync_request': {
          const snapshot = this.orderbook.getSnapshot()
          handler.reply(null, { snapshot })
          break
        }
        
        default:
          handler.reply(new Error('Unknown action'))
      }
    } catch (err) {
      handler.reply(err)
    }
  }

  /**
   * Initialize RPC client
   */
  _startRPCClient() {
    this.rpcClient = new PeerRPCClient(this.link, {})
    this.rpcClient.init()
  }

  /**
   * Initialize and start publisher
   */
  _startPublisher() {
    return new Promise((resolve) => {
      this.pub = new PeerPub(this.link, {})
      this.pub.init()
      
      const service = this.pub.transport('server')
      this.pubPort = 1024 + Math.floor(Math.random() * 10000)
      service.listen(this.pubPort)
      
      // Announce feed
      setInterval(() => {
        this.link.announce('exchange_feed', service.port, {})
      }, 1000)
      
      console.log(`[${this.nodeId.slice(0, 8)}] Publisher listening on port ${this.pubPort}`)
      resolve()
    })
  }

  /**
   * Initialize and start subscriber
   */
  _startSubscriber() {
    return new Promise((resolve) => {
      this.sub = new PeerSub(this.link, {})
      this.sub.init()
      
      // Subscribe - will handle connection errors internally
      this.sub.sub('exchange_feed', { timeout: 10000 })
      
      this.sub.on('connected', () => {
        console.log(`[${this.nodeId.slice(0, 8)}] Subscriber connected to feed`)
      })
      
      this.sub.on('disconnected', () => {
        // Normal disconnection, can happen when no pub available
      })
      
      this.sub.on('message', (msg) => {
        this._handleFeedMessage(msg)
      })
      
      resolve()
    })
  }

  /**
   * Handle incoming pub/sub messages
   */
  _handleFeedMessage(msg) {
    try {
      const data = JSON.parse(msg)
      
      switch (data.type) {
        case 'new_order': {
          const order = Order.fromJSON(data.order)
          
          // Skip our own orders
          if (order.nodeId === this.nodeId) {
            return
          }
          
          const result = this.orderbook.addOrder(order)
          
          // Notify
          if (this.onOrderCallback) {
            this.onOrderCallback(order, result)
          }
          
          // If we created trades, broadcast them
          if (result.trades.length > 0) {
            result.trades.forEach(trade => this._broadcastTrade(trade))
          }
          
          break
        }
        
        case 'trade': {
          const trade = Trade.fromJSON(data.trade)
          
          // Skip our own trades
          if (trade.nodeId === this.nodeId) {
            return
          }
          
          const applied = this.orderbook.applyTrade(trade)
          
          // Notify
          if (applied && this.onTradeCallback) {
            this.onTradeCallback(trade)
          }
          
          break
        }
      }
    } catch (err) {
      console.error(`[${this.nodeId.slice(0, 8)}] Error processing feed message:`, err.message)
    }
  }

  /**
   * Sync orderbook with existing peers
   */
  _syncWithPeers() {
    this.rpcClient.request('exchange', { action: 'sync_request' }, { timeout: 5000 }, (err, data) => {
      if (err) {
        console.log(`[${this.nodeId.slice(0, 8)}] No peers to sync with (first node?)`)
        return
      }
      
      if (data && data.snapshot) {
        this.orderbook.loadSnapshot(data.snapshot)
        console.log(`[${this.nodeId.slice(0, 8)}] Synced orderbook from peer`)
      }
    })
  }

  /**
   * Submit a new order to the exchange
   */
  submitOrder(side, price, amount) {
    if (!this.isReady) {
      throw new Error('Node not ready yet')
    }
    
    const order = new Order({
      side,
      price,
      amount,
      nodeId: this.nodeId
    })
    
    // Add to local orderbook first
    const result = this.orderbook.addOrder(order)
    
    // Broadcast to other nodes via both Pub/Sub and RPC for reliability
    this._broadcastOrder(order)
    this._broadcastOrderViaRPC(order)
    
    // If we created trades, broadcast them
    if (result.trades.length > 0) {
      result.trades.forEach(trade => {
        this._broadcastTrade(trade)
        this._broadcastTradeViaRPC(trade)
      })
      
      // Notify
      if (this.onTradeCallback) {
        result.trades.forEach(trade => this.onTradeCallback(trade))
      }
    }
    
    // Notify
    if (this.onOrderCallback) {
      this.onOrderCallback(order, result)
    }
    
    return { order, result }
  }

  /**
   * Broadcast a new order via pub/sub
   */
  _broadcastOrder(order) {
    const service = this.pub.transport('server')
    const message = JSON.stringify({
      type: 'new_order',
      order: order.toJSON()
    })
    service.pub(message)
  }

  /**
   * Broadcast a trade execution via pub/sub
   */
  _broadcastTrade(trade) {
    const service = this.pub.transport('server')
    const message = JSON.stringify({
      type: 'trade',
      trade: trade.toJSON()
    })
    service.pub(message)
  }

  /**
   * Broadcast a new order via RPC to all peers
   */
  _broadcastOrderViaRPC(order) {
    this.rpcClient.map('exchange', {
      action: 'new_order',
      order: order.toJSON()
    }, { timeout: 3000 }, (err, data) => {
      if (err && err.message !== 'ERR_GRAPE_LOOKUP_EMPTY') {
        console.log(`[${this.nodeId.slice(0, 8)}] RPC broadcast order failed:`, err.message)
      }
    })
  }

  /**
   * Broadcast a trade via RPC to all peers
   */
  _broadcastTradeViaRPC(trade) {
    this.rpcClient.map('exchange', {
      action: 'trade_confirm',
      trade: trade.toJSON()
    }, { timeout: 3000 }, (err, data) => {
      if (err && err.message !== 'ERR_GRAPE_LOOKUP_EMPTY') {
        console.log(`[${this.nodeId.slice(0, 8)}] RPC broadcast trade failed:`, err.message)
      }
    })
  }

  /**
   * Get current orderbook state
   */
  getOrderbook() {
    return this.orderbook.getSnapshot()
  }

  /**
   * Stop the exchange node
   */
  stop() {
    if (this.link) {
      this.link.stop()
    }
    if (this.rpcClient) {
      this.rpcClient.stop()
    }
    console.log(`[${this.nodeId.slice(0, 8)}] Exchange node stopped`)
  }

  /**
   * Register callback for trade events
   */
  onTrade(callback) {
    this.onTradeCallback = callback
  }

  /**
   * Register callback for order events
   */
  onOrder(callback) {
    this.onOrderCallback = callback
  }
}

module.exports = ExchangeNode

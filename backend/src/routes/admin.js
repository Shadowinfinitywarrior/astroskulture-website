import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { syncPendingOrders } from '../controllers/paymentController.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import Category from '../models/Category.js';
import DeletedProduct from '../models/DeletedProduct.js';
import CustomDesign from '../models/CustomDesign.js';
import WaitingCheckout from '../models/WaitingCheckout.js';
import { invalidateHomepageCache } from './homepage.js';

const router = express.Router();

// Never cache admin API responses
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Protect all admin routes
router.use(authenticateAdmin);

// Admin products routes
router.get('/products', async (req, res) => {
  try {
    // Admin should see ALL products (both active and inactive)
    const products = await Product.find()
      .populate({
        path: 'category',
        select: 'name slug'
      })
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: products
    });
  } catch (error) {
    console.error('Error fetching products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching products',
      error: error.message
    });
  }
});

router.post('/products', async (req, res) => {
  try {
    // Rename categoryId to category for the model
    if (req.body.categoryId && !req.body.category) {
      req.body.category = req.body.categoryId;
      delete req.body.categoryId;
    }

    // Calculate totalStock from sizes if provided
    if (req.body.sizes && Array.isArray(req.body.sizes)) {
      req.body.totalStock = req.body.sizes.reduce((total, size) => total + (size.stock || 0), 0);
    }

    // Validate required fields
    if (!req.body.name || !req.body.description || !req.body.price || !req.body.category) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: name, description, price, category'
      });
    }

    // Validate category exists
    const category = await Category.findById(req.body.category);
    if (!category) {
      return res.status(400).json({
        success: false,
        message: 'Invalid category ID'
      });
    }

    // Handle duplicate slug by adding timestamp suffix
    let slug = req.body.slug || req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    const baseSlug = slug;
    let count = 0;
    while (true) {
      try {
        const product = new Product({
          ...req.body,
          slug
        });
        await product.save();

        const populatedProduct = await Product.findById(product._id)
          .populate({
            path: 'category',
            select: 'name slug'
          })
          .lean();

        invalidateHomepageCache();

        return res.status(201).json({
          success: true,
          data: populatedProduct
        });
      } catch (error) {
        // If duplicate slug error, retry with modified slug
        if (error.code === 11000 && error.keyPattern && error.keyPattern.slug) {
          count++;
          slug = `${baseSlug}-${count}`;
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    console.error('❌ Error creating product:', error);
    res.status(400).json({
      success: false,
      message: 'Error creating product',
      error: error.message,
      details: error.errors ? Object.keys(error.errors).join(', ') : null
    });
  }
});

router.put('/products/:id', async (req, res) => {
  try {
    // Rename categoryId to category for the model
    if (req.body.categoryId && !req.body.category) {
      req.body.category = req.body.categoryId;
      delete req.body.categoryId;
    }

    // Calculate totalStock from sizes if provided
    if (req.body.sizes && Array.isArray(req.body.sizes)) {
      req.body.totalStock = req.body.sizes.reduce((total, size) => total + (size.stock || 0), 0);
    }

    // Validate category exists if provided
    if (req.body.category) {
      const category = await Category.findById(req.body.category);
      if (!category) {
        return res.status(400).json({
          success: false,
          message: 'Invalid category ID'
        });
      }
    }

    const product = await Product.findByIdAndUpdate(
      req.params.id,
      { ...req.body, updatedAt: Date.now() },
      { new: true, runValidators: true }
    )
      .populate({
        path: 'category',
        select: 'name slug'
      })
      .lean();

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    invalidateHomepageCache();

    res.json({
      success: true,
      data: product
    });
  } catch (error) {
    console.error('Error updating product:', error);
    res.status(400).json({
      success: false,
      message: 'Error updating product',
      error: error.message
    });
  }
});

router.delete('/products/:id', async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    try {
      await Product.findByIdAndDelete(req.params.id);
      invalidateHomepageCache();

      res.json({
        success: true,
        message: 'Product deleted successfully'
      });
    } catch (deleteError) {
      console.warn('⚠️ Failed to delete product from database, moving to deleted products:', deleteError.message);

      try {
        const deletedProduct = new DeletedProduct({
          originalProductId: product._id,
          productData: {
            name: product.name,
            description: product.description,
            price: product.price,
            discountPrice: product.discountPrice,
            category: product.category,
            images: product.images,
            slug: product.slug,
            totalStock: product.totalStock
          },
          reason: 'system_error',
          canRestore: true
        });

        await deletedProduct.save();
        invalidateHomepageCache();

        console.log('✅ Product moved to DeletedProduct collection');

        res.json({
          success: true,
          message: 'Product marked for deletion (moved to archive)',
          archived: true
        });
      } catch (archiveError) {
        console.error('❌ Failed to archive deleted product:', archiveError);
        throw archiveError;
      }
    }
  } catch (error) {
    console.error('Error deleting product:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting product',
      error: error.message
    });
  }
});

// Admin categories routes
router.get('/categories', async (req, res) => {
  try {
    const categories = await Category.find().sort({ displayOrder: 1, name: 1 });
    res.json({
      success: true,
      data: categories
    });
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching categories',
      error: error.message
    });
  }
});

router.post('/categories', async (req, res) => {
  try {
    const category = new Category(req.body);
    await category.save();

    res.status(201).json({
      success: true,
      data: category
    });
  } catch (error) {
    console.error('Error creating category:', error);
    res.status(400).json({
      success: false,
      message: 'Error creating category',
      error: error.message
    });
  }
});

router.put('/categories/:id', async (req, res) => {
  try {
    const category = await Category.findByIdAndUpdate(
      req.params.id,
      { ...req.body, updatedAt: Date.now() },
      { new: true, runValidators: true }
    );

    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found'
      });
    }

    res.json({
      success: true,
      data: category
    });
  } catch (error) {
    console.error('Error updating category:', error);
    res.status(400).json({
      success: false,
      message: 'Error updating category',
      error: error.message
    });
  }
});

router.delete('/categories/:id', async (req, res) => {
  try {
    const category = await Category.findByIdAndUpdate(
      req.params.id,
      { isActive: false, updatedAt: Date.now() },
      { new: true }
    );

    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found'
      });
    }

    res.json({
      success: true,
      message: 'Category deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting category:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting category',
      error: error.message
    });
  }
});

// Admin orders routes (only confirmed/paid orders, excluding unpaid/failed attempts)
router.get('/orders', async (req, res) => {
  try {
    const orders = await Order.find({
      $or: [
        { paymentStatus: 'paid' },
        { paymentMethod: 'cod', status: { $ne: 'cancelled' } }
      ]
    })
      .populate('userId', 'email fullName phone')
      .populate('items.productId', 'name images')
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: orders
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching orders',
      error: error.message
    });
  }
});

// Admin Waiting Checkouts routes (users who proceeded for checkout / payment but did not pay)
router.get('/waiting', async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {
      status: status && status !== 'all' ? status : { $ne: 'converted' }
    };

    const waitingList = await WaitingCheckout.find(filter)
      .populate('userId', 'email fullName phone')
      .populate('items.productId', 'name images slug')
      .sort({ lastActivityAt: -1, updatedAt: -1 })
      .lean();

    res.json({
      success: true,
      data: waitingList
    });
  } catch (error) {
    console.error('Error fetching waiting checkouts:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching waiting checkouts',
      error: error.message
    });
  }
});

router.delete('/waiting/:id', async (req, res) => {
  try {
    const removed = await WaitingCheckout.findByIdAndDelete(req.params.id);
    if (!removed) {
      return res.status(404).json({
        success: false,
        message: 'Waiting checkout entry not found'
      });
    }
    res.json({
      success: true,
      message: 'Waiting checkout entry deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting waiting checkout:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting waiting checkout',
      error: error.message
    });
  }
});

router.delete('/waiting', async (req, res) => {
  try {
    const result = await WaitingCheckout.deleteMany({ status: { $ne: 'converted' } });
    res.json({
      success: true,
      message: `Cleared ${result.deletedCount} waiting entries`
    });
  } catch (error) {
    console.error('Error clearing waiting checkouts:', error);
    res.status(500).json({
      success: false,
      message: 'Error clearing waiting checkouts',
      error: error.message
    });
  }
});

router.put('/orders/:id/status', async (req, res) => {
  try {
    const { status, paymentStatus } = req.body;
    
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const oldStatus = order.status;
    if (status) {
      order.status = status;
    }
    if (paymentStatus) {
      order.paymentStatus = paymentStatus;
    }
    order.updatedAt = Date.now();
    await order.save();

    // Restore stock if status changed to cancelled
    if (status === 'cancelled' && oldStatus !== 'cancelled') {
      for (const item of order.items) {
        const product = await Product.findById(item.productId);
        if (product) {
          const sizeIndex = product.sizes?.findIndex(s => s.size === item.size);
          if (sizeIndex !== -1) {
            product.sizes[sizeIndex].stock += item.quantity;
            await product.save();
            console.log(`✅ Restored stock for ${product.name} (size: ${item.size}): +${item.quantity}`);
          }
        }
      }
    }

    const populatedOrder = await Order.findById(order._id)
      .populate('userId', 'email fullName')
      .populate('items.productId', 'name images');

    res.json({
      success: true,
      data: populatedOrder
    });
  } catch (error) {
    console.error('Error updating order status:', error);
    res.status(400).json({
      success: false,
      message: 'Error updating order status',
      error: error.message
    });
  }
});

router.put('/orders/:id/payment-status', async (req, res) => {
  try {
    const { paymentStatus } = req.body;
    if (!paymentStatus) {
      return res.status(400).json({
        success: false,
        message: 'Payment status is required'
      });
    }

    const order = await Order.findByIdAndUpdate(
      req.params.id,
      { paymentStatus, updatedAt: Date.now() },
      { new: true }
    )
      .populate('userId', 'email fullName')
      .populate('items.productId', 'name images');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    res.json({
      success: true,
      data: order
    });
  } catch (error) {
    console.error('Error updating order payment status:', error);
    res.status(400).json({
      success: false,
      message: 'Error updating payment status',
      error: error.message
    });
  }
});

router.put('/orders/:id', async (req, res) => {
  try {
    const { subtotal, tax, shipping, total } = req.body;
    const order = await Order.findByIdAndUpdate(
      req.params.id,
      { 
        subtotal: subtotal !== undefined ? subtotal : undefined,
        tax: tax !== undefined ? tax : undefined,
        shipping: shipping !== undefined ? shipping : undefined,
        total: total !== undefined ? total : undefined,
        updatedAt: Date.now() 
      },
      { new: true }
    )
      .populate('userId', 'email fullName')
      .populate('items.productId', 'name images');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    res.json({
      success: true,
      data: order
    });
  } catch (error) {
    console.error('Error updating order prices:', error);
    res.status(400).json({
      success: false,
      message: 'Error updating order prices',
      error: error.message
    });
  }
});

router.delete('/orders/:id', async (req, res) => {
  try {
    const order = await Order.findByIdAndDelete(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    res.json({
      success: true,
      message: 'Order deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting order:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting order',
      error: error.message
    });
  }
});

// Admin users routes
router.get('/users', async (req, res) => {
  try {
    const users = await User.find().select('-password').sort({ createdAt: -1 });
    res.json({
      success: true,
      data: users
    });
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching users',
      error: error.message
    });
  }
});

router.post('/users', async (req, res) => {
  try {
    const user = new User(req.body);
    await user.save();

    // Return user without password
    const userWithoutPassword = await User.findById(user._id).select('-password');
    res.status(201).json({
      success: true,
      data: userWithoutPassword
    });
  } catch (error) {
    console.error('Error creating user:', error);
    res.status(400).json({
      success: false,
      message: 'Error creating user',
      error: error.message
    });
  }
});

router.put('/users/:id', async (req, res) => {
  try {
    // Don't allow password updates through this route
    const { password, ...updateData } = req.body;

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { ...updateData, updatedAt: Date.now() },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    console.error('Error updating user:', error);
    res.status(400).json({
      success: false,
      message: 'Error updating user',
      error: error.message
    });
  }
});

router.delete('/users/:id', async (req, res) => {
  try {
    const userId = req.params.id;

    // First delete related data
    const Wishlist = (await import('../models/Wishlist.js')).default;
    const Review = (await import('../models/Review.js')).default;

    // Delete user's wishlist items
    await Wishlist.deleteMany({ userId });

    // Delete user's reviews
    await Review.deleteMany({ userId });

    // Delete user's orders (optional - you might want to keep order history)
    // Uncomment the following line if you want to delete orders when user is deleted
    // await Order.deleteMany({ userId });

    // Now delete the user
    const user = await User.findByIdAndDelete(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      message: 'User and associated data deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting user',
      error: error.message
    });
  }
});

// Admin dashboard stats
router.get('/stats', async (req, res) => {
  try {
    const paidOrderFilter = {
      $or: [
        { paymentStatus: 'paid' },
        { paymentMethod: 'cod', status: { $ne: 'cancelled' } }
      ]
    };
    const [
      totalProducts,
      activeProducts,
      totalUsers,
      totalOrders,
      pendingOrders,
      totalCategories,
      totalCustomDesigns,
      pendingCustomDesigns,
      waitingCount
    ] = await Promise.all([
      Product.countDocuments(),
      Product.countDocuments({ isActive: true }),
      User.countDocuments(),
      Order.countDocuments(paidOrderFilter),
      Order.countDocuments({ ...paidOrderFilter, status: 'pending' }),
      Category.countDocuments({ isActive: true }),
      CustomDesign.countDocuments(),
      CustomDesign.countDocuments({ status: 'pending' }),
      WaitingCheckout.countDocuments({ status: { $ne: 'converted' } })
    ]);

    // Get recent orders
    const recentOrders = await Order.find(paidOrderFilter)
      .populate('userId', 'fullName email') // FIXED: use userId instead of user if model uses userId
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    // Get low stock products
    const lowStockProducts = await Product.find({
      $or: [
        { totalStock: { $lte: 10 } },
        { 'sizes.stock': { $lte: 5 } }
      ],
      isActive: true
    })
      .populate({
        path: 'category',
        select: 'name'
      })
      .limit(10)
      .lean();

    // Calculate total revenue
    const revenueResult = await Order.aggregate([
      { $match: { paymentStatus: 'paid' } },
      { $group: { _id: null, total: { $sum: '$total' } } }
    ]);
    const totalRevenue = revenueResult.length > 0 ? revenueResult[0].total : 0;

    res.json({
      success: true,
      data: {
        totalProducts,
        activeProducts,
        totalUsers,
        totalOrders,
        pendingOrders,
        totalCategories,
        totalRevenue,
        recentOrders,
        lowStockProducts,
        totalCustomDesigns,
        pendingCustomDesigns,
        waitingCount
      }
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching dashboard stats',
      error: error.message
    });
  }
});

// Deleted products routes
router.get('/deleted-products', async (req, res) => {
  try {
    const deletedProducts = await DeletedProduct.find()
      .sort({ deletedAt: -1 })
      .lean();

    res.json({
      success: true,
      data: deletedProducts
    });
  } catch (error) {
    console.error('Error fetching deleted products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching deleted products',
      error: error.message
    });
  }
});

router.delete('/deleted-products/:id', async (req, res) => {
  try {
    const deletedProduct = await DeletedProduct.findByIdAndDelete(req.params.id);

    if (!deletedProduct) {
      return res.status(404).json({
        success: false,
        message: 'Deleted product not found'
      });
    }

    res.json({
      success: true,
      message: 'Deleted product permanently removed'
    });
  } catch (error) {
    console.error('Error deleting from archive:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting from archive',
      error: error.message
    });
  }
});

router.post('/deleted-products/:id/restore', async (req, res) => {
  try {
    const deletedProduct = await DeletedProduct.findById(req.params.id);

    if (!deletedProduct) {
      return res.status(404).json({
        success: false,
        message: 'Deleted product not found'
      });
    }

    if (!deletedProduct.canRestore) {
      return res.status(400).json({
        success: false,
        message: 'This product cannot be restored'
      });
    }

    const restoredProduct = new Product({
      ...deletedProduct.productData,
      isActive: true
    });

    await restoredProduct.save();
    await DeletedProduct.findByIdAndDelete(req.params.id);
    invalidateHomepageCache();

    res.json({
      success: true,
      message: 'Product restored successfully',
      data: restoredProduct
    });
  } catch (error) {
    console.error('Error restoring product:', error);
    res.status(500).json({
      success: false,
      message: 'Error restoring product',
      error: error.message
    });
  }
});

router.post('/reset-db', async (req, res) => {
  try {
    const { products, orders, users, reviews, all } = req.body;
    const results = {};

    // 1. Reset Products
    if (products || all) {
      // Delete all products
      await Product.deleteMany({});
      // Delete all deleted/archived products
      await DeletedProduct.deleteMany({});
      results.products = 'All products deleted';
    }

    // 2. Reset Orders
    if (orders || all) {
      await Order.deleteMany({});
      await WaitingCheckout.deleteMany({});
      results.orders = 'All orders and waiting checkouts deleted';
    }

    // 3. Reset Reviews
    if (reviews || all) {
      const Review = (await import('../models/Review.js')).default;
      await Review.deleteMany({});
      results.reviews = 'All reviews deleted';
    }

    // 4. Reset Users (except admin if possible, but request says "Users")
    // Usually we want to keep the current admin user active so they don't get locked out immediately
    if (users || all) {
      // Delete all users except the one making the request (assuming req.admin exists)
      // or just delete non-admin users?
      // The requirement suggests a "Master Reset", which usually implies wiping everything.
      // However, deleting the current admin would return a 401 on the response potentially? 
      // No, the response is sent before the token invalidates technically, but usually better to keep admins or self.

      // Let's delete ALL users with role 'customer'.
      await User.deleteMany({ role: 'customer' });
      results.users = 'All customer accounts deleted';

      // If 'all' is strictly everything, maybe we delete all? 
      // Safe bet: Delete customers. Only delete admins if we are sure.
      // Let's stick to deleting customers for safety unless explicitly requested otherwise.
    }

    // If 'all' was selected, maybe we also want to reset categories/banners etc?
    // The UI had specific checkboxes. 'all' is just a helper for those checkboxes.
    // But let's check if we missed anything.

    res.json({
      success: true,
      message: 'Database reset successful',
      results
    });
  } catch (error) {
    console.error('Error resetting database:', error);
    res.status(500).json({
      success: false,
      message: 'Error resetting database',
      error: error.message
    });
  }
});

// Sync pending payments with Razorpay
router.post('/sync-payments', syncPendingOrders);

export default router;
